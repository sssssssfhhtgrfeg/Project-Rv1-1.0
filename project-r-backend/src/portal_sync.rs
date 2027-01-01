//! Portal & Hybrid Sync bridge for the four creator toggles.
//!
//! Flow: web portal (`portal_vault.json`) -> launcher -> `POST /api/projectr/portal/sync`
//! -> redb `AccountVault.portal_sync` -> profile attributes served by QueryProfile.
//! The hook (`ProjectR_Hook.dll`) and gameserver (`ProjectR_GS.dll`) read the same JSON
//! shape from `PROJECTR_PORTAL_SYNC_JSON` or `ProjectR_Data/portal_vault.json`, and can
//! also read it from `GET /api/projectr/portal/sync`.

use chrono::Utc;
use project_r_shared::{AccountVault, McpItem, McpProfileId, PortalSyncSettings};
use serde_json::{json, Value};

#[allow(dead_code)]
pub const DEFAULT_ACCOUNT_ID: &str = "ProjectR_OfflineUser";

pub fn settings_json(settings: &PortalSyncSettings) -> Value {
    json!({
        "disableMarks": settings.disable_marks,
        "classicEmoteWheel": settings.classic_emote_wheel,
        "victoryCrowns": settings.victory_crowns,
        "rankedRank": settings.ranked_rank,
    })
}

fn first_value<'a>(payload: &'a Value, camel: &str, snake: &str) -> Option<&'a Value> {
    payload.get(camel).or_else(|| payload.get(snake))
}

/// Merge a partial JSON payload (camelCase or snake_case keys) onto the current settings.
/// Values with a wrong JSON type are ignored. The result is always sanitized.
pub fn merge_settings(current: &PortalSyncSettings, payload: &Value) -> PortalSyncSettings {
    let mut next = current.clone();
    if let Some(v) = first_value(payload, "disableMarks", "disable_marks").and_then(Value::as_bool) {
        next.disable_marks = v;
    }
    if let Some(v) =
        first_value(payload, "classicEmoteWheel", "classic_emote_wheel").and_then(Value::as_bool)
    {
        next.classic_emote_wheel = v;
    }
    if let Some(v) = first_value(payload, "victoryCrowns", "victory_crowns").and_then(Value::as_u64) {
        next.victory_crowns = u32::try_from(v).unwrap_or(u32::MAX);
    }
    if let Some(v) = first_value(payload, "rankedRank", "ranked_rank").and_then(Value::as_str) {
        next.ranked_rank = v.to_string();
    }
    next.sanitized()
}

const ALLOWED_GRANT_PREFIXES: &[&str] = &[
    "AthenaCharacter:",
    "AthenaBackpack:",
    "AthenaPickaxe:",
    "AthenaGlider:",
    "AthenaDance:",
    "AthenaItemWrap:",
    "AthenaMusicPack:",
    "CosmeticShoes:",
    "CosmeticCompanion:",
    "VehicleCosmetics",
    "Sparks",
];

fn is_allowed_grant_template(raw: &str) -> bool {
    let tid = raw.trim();
    if tid.is_empty() || tid.len() > 128 || tid.to_ascii_lowercase().contains("currency:") {
        return false;
    }
    ALLOWED_GRANT_PREFIXES
        .iter()
        .any(|prefix| tid.starts_with(prefix))
}

/// Apply free pack/Crew purchases forwarded by the portal: V-Bucks balance,
/// granted cosmetic templates, Battle Pass levels and premium unlocks.
pub fn apply_pack_grants(vault: &mut AccountVault, payload: &Value) -> bool {
    let now = Utc::now();
    let mut any_changed = false;

    if let Some(vbucks) = payload.get("vbucks").and_then(Value::as_i64) {
        let target = vbucks.clamp(0, 250_000);
        if vault.vbucks != target {
            vault.vbucks = target;
            any_changed = true;
        }
        if let Some(cc) = vault.profiles.get_mut(McpProfileId::CommonCore.as_str()) {
            let mut changed = false;
            if let Some(mtx) = cc.items.get_mut("Currency:MtxPurchased") {
                if mtx.quantity != target {
                    mtx.quantity = target;
                    changed = true;
                }
            }
            if changed {
                cc.rvn = cc.rvn.saturating_add(1);
                cc.command_revision = cc.command_revision.saturating_add(1);
                cc.updated = now;
            }
        }
    }

    let templates = payload
        .get("grantedTemplateIds")
        .or_else(|| payload.get("granted_template_ids"))
        .and_then(Value::as_array);
    if let Some(list) = templates {
        let mut athena_changed = false;
        if let Some(athena) = vault.profiles.get_mut(McpProfileId::Athena.as_str()) {
            for item in list {
                let Some(raw) = item.as_str() else { continue };
                let tid = raw.trim();
                if !is_allowed_grant_template(tid) {
                    continue;
                }
                if !crate::shop_ai::items_contain_template(&athena.items, tid) {
                    athena.items.insert(
                        tid.to_string(),
                        McpItem {
                            template_id: tid.to_string(),
                            attributes: json!({
                                "item_seen": false,
                                "purchased_via": "Portal Pack",
                                "source": "portal_sync"
                            }),
                            quantity: 1,
                        },
                    );
                    athena_changed = true;
                }
            }
            if athena_changed {
                athena.rvn = athena.rvn.saturating_add(1);
                athena.command_revision = athena.command_revision.saturating_add(1);
                athena.updated = now;
            }
        }
        any_changed = any_changed || athena_changed;
    }

    let pass_levels = payload
        .get("passLevels")
        .or_else(|| payload.get("pass_levels"))
        .and_then(Value::as_u64)
        .unwrap_or(0)
        .min(1_000) as u32;
    if pass_levels > 0 {
        let _ = crate::lobby::grant_pass_levels(vault, pass_levels);
        any_changed = true;
    }

    let grant_premium = payload
        .get("grantPassPremium")
        .or_else(|| payload.get("grant_pass_premium"))
        .and_then(Value::as_bool)
        .unwrap_or(false);
    if grant_premium {
        let _ = crate::lobby::grant_pass_premium_all(vault);
        any_changed = true;
    }

    if any_changed {
        vault.updated_at = now;
    }
    any_changed
}

/// Write the profile-visible values (Victory Crowns and Ranked tier) into the profiles
/// that the client reads from QueryProfile. Returns true when at least one profile changed.
pub fn apply_to_profiles(vault: &mut AccountVault) -> bool {
    let settings = vault.portal_sync.clone();
    let now = Utc::now();
    let mut any_changed = false;

    if let Some(athena) = vault.profiles.get_mut(McpProfileId::Athena.as_str()) {
        let mut changed = false;
        if let Some(attrs) = athena.stats.get_mut("attributes").and_then(Value::as_object_mut) {
            if attrs.get("crown_wins").and_then(Value::as_u64) != Some(u64::from(settings.victory_crowns)) {
                attrs.insert("crown_wins".to_string(), json!(settings.victory_crowns));
                changed = true;
            }
            if attrs.get("ranked_rank").and_then(Value::as_str) != Some(settings.ranked_rank.as_str()) {
                attrs.insert("ranked_rank".to_string(), json!(settings.ranked_rank));
                changed = true;
            }
            if attrs.get("ranked_tier").and_then(Value::as_str) != Some(settings.ranked_rank.as_str()) {
                attrs.insert("ranked_tier".to_string(), json!(settings.ranked_rank));
                changed = true;
            }
        }
        if changed {
            athena.rvn = athena.rvn.saturating_add(1);
            athena.command_revision = athena.command_revision.saturating_add(1);
            athena.updated = now;
            any_changed = true;
        }
    }

    if let Some(common_core) = vault.profiles.get_mut(McpProfileId::CommonCore.as_str()) {
        let mut changed = false;
        if let Some(attrs) = common_core.stats.get_mut("attributes").and_then(Value::as_object_mut) {
            if attrs.get("victory_crowns").and_then(Value::as_u64) != Some(u64::from(settings.victory_crowns)) {
                attrs.insert("victory_crowns".to_string(), json!(settings.victory_crowns));
                changed = true;
            }
            if attrs.get("ranked_rank").and_then(Value::as_str) != Some(settings.ranked_rank.as_str()) {
                attrs.insert("ranked_rank".to_string(), json!(settings.ranked_rank));
                changed = true;
            }
        }
        if changed {
            common_core.rvn = common_core.rvn.saturating_add(1);
            common_core.command_revision = common_core.command_revision.saturating_add(1);
            common_core.updated = now;
            any_changed = true;
        }
    }

    any_changed
}

/// Fill profile attributes that older vaults do not have yet, without overwriting values
/// that already exist (for example crown wins incremented by match rewards).
pub fn fill_missing_profile_attributes(
    profile: &mut project_r_shared::McpProfile,
    profile_id: McpProfileId,
    settings: &PortalSyncSettings,
) {
    let Some(attrs) = profile.stats.get_mut("attributes").and_then(Value::as_object_mut) else {
        return;
    };
    if profile_id == McpProfileId::Athena {
        attrs
            .entry("crown_wins".to_string())
            .or_insert_with(|| json!(settings.victory_crowns));
        attrs
            .entry("ranked_rank".to_string())
            .or_insert_with(|| json!(settings.ranked_rank));
        attrs
            .entry("ranked_tier".to_string())
            .or_insert_with(|| json!(settings.ranked_rank));
    } else if profile_id == McpProfileId::CommonCore {
        attrs
            .entry("victory_crowns".to_string())
            .or_insert_with(|| json!(settings.victory_crowns));
        attrs
            .entry("ranked_rank".to_string())
            .or_insert_with(|| json!(settings.ranked_rank));
    }
}

/// JSON body returned by `GET/POST /api/projectr/portal/sync`.
pub fn describe(account_id: &str, vault: &AccountVault) -> Value {
    let athena_attrs = vault
        .profiles
        .get(McpProfileId::Athena.as_str())
        .and_then(|p| p.stats.get("attributes"));
    let common_core_attrs = vault
        .profiles
        .get(McpProfileId::CommonCore.as_str())
        .and_then(|p| p.stats.get("attributes"));
    json!({
        "ok": true,
        "accountId": account_id,
        "settings": settings_json(&vault.portal_sync),
        "applied": {
            "athenaCrownWins": athena_attrs.and_then(|a| a.get("crown_wins")).cloned().unwrap_or(Value::Null),
            "athenaRankedRank": athena_attrs.and_then(|a| a.get("ranked_rank")).cloned().unwrap_or(Value::Null),
            "commonCoreVictoryCrowns": common_core_attrs.and_then(|a| a.get("victory_crowns")).cloned().unwrap_or(Value::Null),
            "bannerIcon": athena_attrs.and_then(|a| a.get("banner_icon")).cloned().unwrap_or(Value::Null),
            "bannerColor": athena_attrs.and_then(|a| a.get("banner_color")).cloned().unwrap_or(Value::Null),
        },
        "vaultUpdatedAt": vault.updated_at,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use project_r_shared::ProgressionMode;

    fn test_vault() -> AccountVault {
        crate::catalog::build_default_vault(
            DEFAULT_ACCOUNT_ID,
            "Tester",
            ProgressionMode::UnlockAll,
            0,
            0,
        )
    }

    #[test]
    fn default_settings_match_portal_defaults() {
        let d = PortalSyncSettings::default();
        assert!(!d.disable_marks);
        assert!(!d.classic_emote_wheel);
        assert_eq!(d.victory_crowns, 2840);
        assert_eq!(d.ranked_rank, "Unreal #1");
        let as_json = serde_json::to_value(&d).unwrap();
        assert_eq!(as_json["disableMarks"], json!(false));
        assert_eq!(as_json["classicEmoteWheel"], json!(false));
        assert_eq!(as_json["victoryCrowns"], json!(2840));
        assert_eq!(as_json["rankedRank"], json!("Unreal #1"));
    }

    #[test]
    fn merge_clamps_crowns_and_sanitizes_rank() {
        let next = merge_settings(
            &PortalSyncSettings::default(),
            &json!({
                "disableMarks": true,
                "classicEmoteWheel": true,
                "victoryCrowns": 500000,
                "rankedRank": "  Unreal \u{0007}#1  "
            }),
        );
        assert!(next.disable_marks);
        assert!(next.classic_emote_wheel);
        assert_eq!(next.victory_crowns, 99_999);
        assert_eq!(next.ranked_rank, "Unreal #1");
    }

    #[test]
    fn merge_accepts_snake_case_aliases() {
        let next = merge_settings(
            &PortalSyncSettings::default(),
            &json!({
                "disable_marks": true,
                "classic_emote_wheel": true,
                "victory_crowns": 12,
                "ranked_rank": "Diamond II"
            }),
        );
        assert!(next.disable_marks);
        assert!(next.classic_emote_wheel);
        assert_eq!(next.victory_crowns, 12);
        assert_eq!(next.ranked_rank, "Diamond II");
    }

    #[test]
    fn merge_ignores_wrong_types_and_blank_rank_falls_back() {
        let current = PortalSyncSettings {
            disable_marks: true,
            classic_emote_wheel: false,
            victory_crowns: 7,
            ranked_rank: "Diamond II".to_string(),
        };
        let unchanged = merge_settings(
            &current,
            &json!({ "disableMarks": "yes", "victoryCrowns": -3, "rankedRank": 42 }),
        );
        assert_eq!(unchanged, current);

        let blank = merge_settings(&current, &json!({ "rankedRank": "   " }));
        assert_eq!(blank.ranked_rank, "Unreal #1");
        assert_eq!(blank.victory_crowns, 7);
    }

    #[test]
    fn apply_to_profiles_updates_attributes_once() {
        let mut vault = test_vault();
        vault.portal_sync = PortalSyncSettings {
            disable_marks: false,
            classic_emote_wheel: true,
            victory_crowns: 7,
            ranked_rank: "Unreal #4".to_string(),
        };
        let athena_rvn = vault.profiles["athena"].rvn;
        let cc_rvn = vault.profiles["common_core"].rvn;

        assert!(apply_to_profiles(&mut vault));
        assert_eq!(vault.profiles["athena"].stats["attributes"]["crown_wins"], json!(7));
        assert_eq!(vault.profiles["athena"].stats["attributes"]["ranked_rank"], json!("Unreal #4"));
        assert_eq!(vault.profiles["athena"].stats["attributes"]["ranked_tier"], json!("Unreal #4"));
        assert_eq!(vault.profiles["common_core"].stats["attributes"]["victory_crowns"], json!(7));
        assert_eq!(vault.profiles["common_core"].stats["attributes"]["ranked_rank"], json!("Unreal #4"));
        assert_eq!(vault.profiles["athena"].rvn, athena_rvn + 1);
        assert_eq!(vault.profiles["common_core"].rvn, cc_rvn + 1);

        assert!(!apply_to_profiles(&mut vault), "second apply must be a no-op");
        assert_eq!(vault.profiles["athena"].rvn, athena_rvn + 1);
        assert_eq!(vault.profiles["common_core"].rvn, cc_rvn + 1);
    }

    #[test]
    fn fill_missing_attributes_keeps_existing_values() {
        let mut vault = test_vault();
        let settings = PortalSyncSettings {
            disable_marks: false,
            classic_emote_wheel: false,
            victory_crowns: 25,
            ranked_rank: "Elite".to_string(),
        };
        let athena = vault.profiles.get_mut("athena").unwrap();
        if let Some(attrs) = athena.stats.get_mut("attributes").and_then(Value::as_object_mut) {
            attrs.remove("crown_wins");
            attrs.remove("ranked_rank");
            attrs.remove("ranked_tier");
            attrs.insert("crown_wins".to_string(), json!(3));
        }
        fill_missing_profile_attributes(athena, McpProfileId::Athena, &settings);
        assert_eq!(athena.stats["attributes"]["crown_wins"], json!(3));
        assert_eq!(athena.stats["attributes"]["ranked_rank"], json!("Elite"));
        assert_eq!(athena.stats["attributes"]["ranked_tier"], json!("Elite"));
    }

    #[test]
    fn describe_reports_settings_and_applied_values() {
        let mut vault = test_vault();
        vault.portal_sync.victory_crowns = 42;
        vault.portal_sync.ranked_rank = "Champion".to_string();
        assert!(apply_to_profiles(&mut vault));
        let body = describe(DEFAULT_ACCOUNT_ID, &vault);
        assert_eq!(body["settings"]["victoryCrowns"], json!(42));
        assert_eq!(body["settings"]["rankedRank"], json!("Champion"));
        assert_eq!(body["applied"]["athenaCrownWins"], json!(42));
        assert_eq!(body["applied"]["athenaRankedRank"], json!("Champion"));
        assert_eq!(body["applied"]["commonCoreVictoryCrowns"], json!(42));
    }

    #[test]
    fn pack_grants_apply_vbucks_templates_levels_and_premium() {
        let mut vault = crate::catalog::build_default_vault(
            DEFAULT_ACCOUNT_ID,
            "Tester",
            ProgressionMode::Progression,
            1_000,
            3,
        );
        let changed = apply_pack_grants(
            &mut vault,
            &json!({
                "vbucks": 14_500,
                "grantedTemplateIds": [
                    "AthenaCharacter:CID_C5S4_Gwenpool_Backport",
                    "Currency:MtxPurchased",
                    "BadPrefix:Thing"
                ],
                "passLevels": 25,
                "grantPassPremium": true
            }),
        );
        assert!(changed);
        assert_eq!(vault.vbucks, 14_500);
        assert_eq!(vault.profiles["common_core"].items["Currency:MtxPurchased"].quantity, 14_500);
        let athena = vault.profiles.get("athena").unwrap();
        assert!(athena.items.contains_key("AthenaCharacter:CID_C5S4_Gwenpool_Backport"));
        assert!(!athena.items.contains_key("Currency:MtxPurchased"));
        assert!(!athena.items.contains_key("BadPrefix:Thing"));
        assert!(vault.lobby.passes.infinite.premium);
        assert!(vault.lobby.passes.og.premium);
        assert!(vault.lobby.passes.lego.premium);
        assert!(vault.lobby.passes.festival.premium);
        assert!(vault.lobby.passes.infinite.level >= 25);
        // Wallet clamps to 250,000 and invalid template entries are ignored.
        apply_pack_grants(
            &mut vault,
            &json!({ "vbucks": 999_999, "grantedTemplateIds": ["Currency:MtxPurchased", 42] }),
        );
        assert_eq!(vault.vbucks, 250_000);
        assert_eq!(vault.profiles["common_core"].items["Currency:MtxPurchased"].quantity, 250_000);
        assert!(!apply_pack_grants(&mut vault, &json!({})));
    }

    #[test]
    fn old_vault_json_without_portal_sync_uses_defaults() {
        let vault = test_vault();
        let mut raw = serde_json::to_value(&vault).unwrap();
        raw.as_object_mut().unwrap().remove("portalSync");
        let decoded: AccountVault = serde_json::from_value(raw).unwrap();
        assert_eq!(decoded.portal_sync, PortalSyncSettings::default());
    }
}
