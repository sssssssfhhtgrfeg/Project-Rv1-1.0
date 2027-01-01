use project_r_shared::{AccountVault, McpItem, ProgressionMode};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashSet};
use std::fs;
use std::path::Path;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LegacyImportReport {
    pub imported_items: usize,
    pub skipped_duplicates: usize,
    pub imported_shop_entries: usize,
    pub total_athena_items: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LockerReplaceReport {
    pub replaced_items: usize,
    pub previous_items: usize,
    pub total_athena_items: usize,
    pub display_name: String,
}

fn normalize_template_id(raw: &str) -> String {
    raw.trim().to_string()
}

fn extract_items_from_athena_json(root: &Value) -> Vec<(String, Value, i64)> {
    let mut out = Vec::new();
    let items_obj = root
        .get("items")
        .and_then(|v| v.as_object())
        .or_else(|| {
            root.get("profileChanges")
                .and_then(|v| v.as_array())
                .and_then(|arr| arr.first())
                .and_then(|c| c.get("profile"))
                .and_then(|p| p.get("items"))
                .and_then(|i| i.as_object())
        });

    if let Some(items) = items_obj {
        for (_key, item) in items {
            let Some(tid) = item.get("templateId").and_then(|v| v.as_str()) else {
                continue;
            };
            let normalized = normalize_template_id(tid);
            if normalized.is_empty() {
                continue;
            }
            // Built-in emotes stay bound to their outfit; never import them as items.
            if crate::locker_checker::is_parent_attached_built_in_emote(&normalized) {
                continue;
            }
            let attrs = item.get("attributes").cloned().unwrap_or_else(|| json!({}));
            let qty = item.get("quantity").and_then(|v| v.as_i64()).unwrap_or(1).max(1);
            out.push((normalized, attrs, qty));
        }
    }
    out
}

fn extract_template_ids_from_shop_json(root: &Value) -> Vec<String> {
    let mut out = Vec::new();
    let arrays: Vec<&Vec<Value>> = [
        root.get("featured").and_then(|v| v.as_array()),
        root.get("daily").and_then(|v| v.as_array()),
        root.get("curated_bundles").and_then(|v| v.as_array()),
        root.get("storefronts").and_then(|v| v.as_array()),
    ]
    .into_iter()
    .flatten()
    .collect();

    for arr in arrays {
        for entry in arr {
            if let Some(tids) = entry.get("template_ids").and_then(|v| v.as_array()) {
                for tid in tids {
                    if let Some(s) = tid.as_str() {
                        out.push(normalize_template_id(s));
                    }
                }
            }
            if let Some(grants) = entry.get("itemGrants").and_then(|v| v.as_array()) {
                for g in grants {
                    if let Some(s) = g.get("templateId").and_then(|v| v.as_str()) {
                        out.push(normalize_template_id(s));
                    }
                }
            }
            if let Some(entries) = entry.get("catalogEntries").and_then(|v| v.as_array()) {
                for ce in entries {
                    if let Some(grants) = ce.get("itemGrants").and_then(|v| v.as_array()) {
                        for g in grants {
                            if let Some(s) = g.get("templateId").and_then(|v| v.as_str()) {
                                out.push(normalize_template_id(s));
                            }
                        }
                    }
                }
            }
        }
    }
    out
}

pub fn import_legacy_values(
    vault: &mut AccountVault,
    athena_json: Option<&Value>,
    shop_json: Option<&Value>,
) -> Result<LegacyImportReport, String> {
    let athena = vault
        .profiles
        .get_mut("athena")
        .ok_or_else(|| "athena profile missing from account vault".to_string())?;

    let mut seen: HashSet<String> = athena
        .items
        .keys()
        .map(|k| k.to_ascii_lowercase())
        .collect();

    let mut imported_items = 0usize;
    let mut skipped_duplicates = 0usize;
    let mut imported_shop_entries = 0usize;

    if let Some(root) = athena_json {
        for (tid, attrs, qty) in extract_items_from_athena_json(root) {
            let lower = tid.to_ascii_lowercase();
            if seen.contains(&lower) {
                skipped_duplicates += 1;
                continue;
            }
            seen.insert(lower);
            athena.items.insert(
                tid.clone(),
                McpItem {
                    template_id: tid,
                    attributes: attrs,
                    quantity: qty,
                },
            );
            imported_items += 1;
        }
    }

    if let Some(root) = shop_json {
        for tid in extract_template_ids_from_shop_json(root) {
            if tid.is_empty() {
                continue;
            }
            let lower = tid.to_ascii_lowercase();
            if seen.contains(&lower) {
                skipped_duplicates += 1;
                continue;
            }
            seen.insert(lower);
            athena.items.insert(
                tid.clone(),
                McpItem {
                    template_id: tid,
                    attributes: json!({
                        "item_seen": false,
                        "imported_from": "legacy_shop_json"
                    }),
                    quantity: 1,
                },
            );
            imported_shop_entries += 1;
        }
    }

    if imported_items > 0 || imported_shop_entries > 0 {
        athena.rvn += 1;
        athena.command_revision += 1;
        athena.updated = chrono::Utc::now();
    }

    Ok(LegacyImportReport {
        imported_items,
        skipped_duplicates,
        imported_shop_entries,
        total_athena_items: athena.items.len(),
    })
}

/// Replace the entire `athena` item map and stats from a portal `athena.json`
/// QueryProfile. Unlike `import_legacy_values` (additive), this removes stale or
/// held items and matches the portal's Unlock All locker exactly.
pub fn replace_athena_from_athena_json(
    vault: &mut AccountVault,
    root: &Value,
) -> Result<LockerReplaceReport, String> {
    let profile = root
        .get("profileChanges")
        .and_then(Value::as_array)
        .and_then(|arr| arr.iter().find_map(|c| c.get("profile")))
        .or_else(|| root.get("profile"))
        .unwrap_or(root);
    let items_obj = profile
        .get("items")
        .and_then(Value::as_object)
        .ok_or_else(|| "athena.json has no items object".to_string())?;

    let mut items: BTreeMap<String, McpItem> = BTreeMap::new();
    for item in items_obj.values() {
        let Some(tid) = item.get("templateId").and_then(Value::as_str) else {
            continue;
        };
        let tid = normalize_template_id(tid);
        if tid.is_empty() {
            continue;
        }
        // Built-in emotes and duplicate catalog aliases stay hidden.
        if crate::locker_checker::is_hidden_locker_cosmetic(&tid) {
            continue;
        }
        let attributes = item.get("attributes").cloned().unwrap_or_else(|| json!({}));
        let quantity = item.get("quantity").and_then(Value::as_i64).unwrap_or(1).max(1);
        items.insert(
            tid.clone(),
            McpItem {
                template_id: tid,
                attributes,
                quantity,
            },
        );
    }

    let display_name = profile
        .get("displayName")
        .and_then(Value::as_str)
        .or_else(|| {
            profile
                .get("stats")
                .and_then(|s| s.get("attributes"))
                .and_then(|a| a.get("displayName"))
                .and_then(Value::as_str)
        })
        .map(|s| s.trim().trim_start_matches("[EPIC]").trim().to_string())
        .filter(|s| !s.is_empty() && s.len() <= 32);

    let attrs = profile
        .get("stats")
        .and_then(|s| s.get("attributes"))
        .and_then(Value::as_object);
    let level = attrs
        .and_then(|a| {
            a.get("accountLevel")
                .or_else(|| a.get("level"))
                .or_else(|| a.get("book_level"))
        })
        .and_then(Value::as_u64);
    let xp = attrs.and_then(|a| a.get("xp")).and_then(Value::as_u64);
    let vbucks = attrs
        .and_then(|a| a.get("mtx_vbucks"))
        .and_then(Value::as_i64)
        .map(|v| v.clamp(0, 250_000));
    let refund_credits = attrs
        .and_then(|a| a.get("refund_credits"))
        .and_then(Value::as_u64);
    let unlock_all = attrs
        .and_then(|a| a.get("progression_mode"))
        .and_then(Value::as_str)
        .map(|m| m.eq_ignore_ascii_case("unlock_all"))
        .unwrap_or(false);

    let now = chrono::Utc::now();
    let (previous_items, total_athena_items) = {
        let athena = vault
            .profiles
            .get_mut("athena")
            .ok_or_else(|| "athena profile missing from account vault".to_string())?;
        let previous_items = athena.items.len();
        athena.items = items;
        if let Some(stats) = profile.get("stats") {
            athena.stats = stats.clone();
        }
        if let Some(name) = &display_name {
            if let Some(attrs) = athena
                .stats
                .get_mut("attributes")
                .and_then(Value::as_object_mut)
            {
                attrs.insert("displayName".to_string(), json!(name));
            }
        }
        athena.rvn = athena.rvn.saturating_add(1);
        athena.command_revision = athena.command_revision.saturating_add(1);
        athena.updated = now;
        (previous_items, athena.items.len())
    };

    if let Some(name) = display_name.clone() {
        vault.display_name = name;
    }
    if let Some(level) = level {
        vault.battle_pass_level = u32::try_from(level).unwrap_or(u32::MAX).min(100_000);
    }
    if let Some(xp) = xp {
        vault.xp = xp;
    }
    if let Some(vbucks) = vbucks {
        vault.vbucks = vbucks;
    }
    if let Some(credits) = refund_credits {
        vault.return_tickets = u32::try_from(credits).unwrap_or(0).min(1000);
    }
    if unlock_all {
        vault.progression_mode = ProgressionMode::UnlockAll;
    }
    if vbucks.is_some() || refund_credits.is_some() {
        if let Some(common_core) = vault.profiles.get_mut("common_core") {
            let mut changed = false;
            if let Some(vbucks) = vbucks {
                if let Some(item) = common_core.items.get_mut("Currency:MtxPurchased") {
                    if item.quantity != vbucks {
                        item.quantity = vbucks;
                        changed = true;
                    }
                } else {
                    common_core.items.insert(
                        "Currency:MtxPurchased".to_string(),
                        McpItem {
                            template_id: "Currency:MtxPurchased".to_string(),
                            attributes: json!({ "platform": "Shared" }),
                            quantity: vbucks,
                        },
                    );
                    changed = true;
                }
            }
            if let Some(credits) = refund_credits {
                if let Some(attrs) = common_core
                    .stats
                    .get_mut("attributes")
                    .and_then(Value::as_object_mut)
                {
                    if attrs.get("refund_credits").and_then(Value::as_u64) != Some(credits) {
                        attrs.insert("refund_credits".to_string(), json!(credits));
                        changed = true;
                    }
                }
            }
            if changed {
                common_core.rvn = common_core.rvn.saturating_add(1);
                common_core.command_revision = common_core.command_revision.saturating_add(1);
                common_core.updated = now;
            }
        }
    }
    vault.updated_at = now;

    Ok(LockerReplaceReport {
        replaced_items: total_athena_items,
        previous_items,
        total_athena_items,
        display_name: display_name.unwrap_or_else(|| vault.display_name.clone()),
    })
}

pub fn import_legacy_files(
    vault: &mut AccountVault,
    athena_path: Option<&Path>,
    shop_path: Option<&Path>,
) -> Result<LegacyImportReport, String> {
    let athena_val = match athena_path {
        Some(p) if p.exists() => {
            let raw = fs::read_to_string(p)
                .map_err(|e| format!("Failed reading {}: {e}", p.display()))?;
            let val: Value = serde_json::from_str(&raw)
                .map_err(|e| format!("Invalid JSON in {}: {e}", p.display()))?;
            Some(val)
        }
        _ => None,
    };

    let shop_val = match shop_path {
        Some(p) if p.exists() => {
            let raw = fs::read_to_string(p)
                .map_err(|e| format!("Failed reading {}: {e}", p.display()))?;
            let val: Value = serde_json::from_str(&raw)
                .map_err(|e| format!("Invalid JSON in {}: {e}", p.display()))?;
            Some(val)
        }
        _ => None,
    };

    import_legacy_values(vault, athena_val.as_ref(), shop_val.as_ref())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::catalog::build_default_vault;
    use project_r_shared::ProgressionMode;

    #[test]
    fn imports_athena_and_shop_without_duplicate_ids() {
        let mut vault = build_default_vault(
            "legacy_test_account",
            "ImporterTest",
            ProgressionMode::Progression,
            1000,
            3,
        );

        let athena_mock = json!({
            "items": {
                "a1": { "templateId": "AthenaCharacter:CID_028_Athena_Commando_F_RenegadeRaider", "attributes": {}, "quantity": 1 },
                "a2": { "templateId": "athenacharacter:cid_028_athena_commando_f_renegaderaider", "attributes": {}, "quantity": 1 }
            }
        });
        let shop_mock = json!({
            "featured": [
                { "template_ids": ["AthenaCharacter:CID_028_Athena_Commando_F_RenegadeRaider", "AthenaPickaxe:Pickaxe_ID_013_Teslacoil"] }
            ]
        });

        let report = import_legacy_values(&mut vault, Some(&athena_mock), Some(&shop_mock))
            .expect("legacy import should succeed");

        assert_eq!(report.imported_items, 1);
        assert_eq!(report.imported_shop_entries, 1);
        assert_eq!(report.skipped_duplicates, 2);
    }

    #[test]
    fn replace_athena_skips_built_in_emotes_and_duplicate_aliases() {
        let mut vault = build_default_vault(
            "replace_test_account",
            "ReplaceTest",
            ProgressionMode::Progression,
            1000,
            3,
        );
        let athena_json = json!({
            "profileChanges": [{
                "profile": {
                    "displayName": "ReplaceTest",
                    "items": {
                        "a1": { "templateId": "AthenaDance:EID_HiFive", "attributes": {}, "quantity": 1 },
                        "a2": { "templateId": "AthenaDance:EID_HiFive_SyncOwned", "attributes": {}, "quantity": 1 },
                        "a3": { "templateId": "AthenaDance:EID_AptlyGoose", "attributes": {}, "quantity": 1 },
                        "a4": { "templateId": "AthenaBackpack:Backpack_HawtChamp", "attributes": {}, "quantity": 1 },
                        "a5": { "templateId": "AthenaBackpack:Backpack_Sparrow_01", "attributes": {}, "quantity": 1 }
                    }
                }
            }]
        });
        let report = replace_athena_from_athena_json(&mut vault, &athena_json)
            .expect("replace should succeed");
        assert_eq!(report.total_athena_items, 2);
        let athena = vault.profiles.get("athena").unwrap();
        assert!(athena.items.contains_key("AthenaDance:EID_HiFive"));
        assert!(athena.items.contains_key("AthenaBackpack:Backpack_HawtChamp"));
        assert!(!athena.items.contains_key("AthenaDance:EID_HiFive_SyncOwned"));
        assert!(!athena.items.contains_key("AthenaDance:EID_AptlyGoose"));
        assert!(!athena.items.contains_key("AthenaBackpack:Backpack_Sparrow_01"));
    }
}
