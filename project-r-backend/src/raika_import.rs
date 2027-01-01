use project_r_shared::{
    is_template_compatible_with_build, template_category, AccountVault, McpItem, RaikaSyncRequest,
    VariantSelection,
};
use serde_json::json;
use std::collections::{HashMap, HashSet};
use uuid::Uuid;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RaikaApplyOutcome {
    pub imported_count: usize,
    pub duplicate_count: usize,
    pub skipped_incompatible_count: usize,
    pub profile_revision: i64,
    pub category_breakdown: HashMap<String, usize>,
}

/// Apply normalized cosmetic template IDs to the account's `athena` profile.
/// The caller invokes this inside `VaultStore::mutate_account` so the profile
/// read-modify-write is covered by the single-writer redb transaction.
pub fn apply_import_to_vault<F>(
    vault: &mut AccountVault,
    extracted: Vec<String>,
    req: &RaikaSyncRequest,
    mut variants_for: F,
) -> Result<RaikaApplyOutcome, String>
where
    F: FnMut(&str) -> Vec<VariantSelection>,
{
    let mut candidates: Vec<String> = Vec::new();
    let mut skipped_incompatible_count = 0usize;
    let mut seen = HashSet::new();
    for template_id in extracted {
        let tid = template_id.trim();
        if tid.is_empty() || !seen.insert(tid.to_string()) {
            continue;
        }
        if !is_template_compatible_with_build(tid, req.target_build.as_deref()) {
            skipped_incompatible_count += 1;
            continue;
        }
        candidates.push(tid.to_string());
    }

    let athena = vault
        .profiles
        .get_mut("athena")
        .ok_or_else(|| "athena profile missing".to_string())?;

    let mut cleared = false;
    if req.overwrite {
        let before = athena.items.len();
        athena.items.retain(|key, item| {
            key.starts_with("CosmeticLocker:")
                || item.template_id.starts_with("CosmeticLocker:")
                || key.starts_with("Currency:")
                || item.template_id.starts_with("Currency:")
        });
        cleared = athena.items.len() != before;
    }

    let mut imported_count = 0usize;
    let mut duplicate_count = 0usize;
    let mut category_breakdown: HashMap<String, usize> = HashMap::new();
    for template_id in candidates {
        if crate::shop_ai::items_contain_template(&athena.items, &template_id) {
            duplicate_count += 1;
            continue;
        }
        let variants = if req.grant_variants {
            variants_for(&template_id)
        } else {
            Vec::new()
        };
        let attributes = json!({
            "max_level_bonus": 0,
            "level": 1,
            "item_seen": true,
            "xp": 0,
            "variants": variants,
            "favorite": false,
        });
        let item_key = Uuid::new_v4().to_string();
        athena.items.insert(
            item_key,
            McpItem {
                template_id: template_id.clone(),
                attributes,
                quantity: 1,
            },
        );
        imported_count += 1;
        let category = template_category(&template_id).to_string();
        *category_breakdown.entry(category).or_insert(0) += 1;
    }

    if imported_count > 0 || cleared {
        athena.rvn += 1;
        athena.command_revision += 1;
        athena.updated = chrono::Utc::now();
    }

    Ok(RaikaApplyOutcome {
        imported_count,
        duplicate_count,
        skipped_incompatible_count,
        profile_revision: athena.rvn as i64,
        category_breakdown,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::catalog::build_default_vault;
    use crate::shop_ai::items_contain_template;
    use project_r_shared::{extract_cosmetic_ids, ProjectRConfig, ProgressionMode};
    use serde_json::Value;

    fn raw_request(payload: Value, overwrite: bool, target_build: Option<&str>, grant_variants: bool) -> RaikaSyncRequest {
        RaikaSyncRequest {
            source: project_r_shared::RaikaSource::RawJson { payload },
            overwrite,
            target_build: target_build.map(str::to_string),
            grant_variants,
        }
    }

    fn test_vault() -> AccountVault {
        build_default_vault("TestAccount", "TestPlayer", ProgressionMode::Progression, 13500, 3)
    }

    #[test]
    fn merge_deduplicates_and_inserts_uuid_keys_with_standard_attributes() {
        let mut vault = test_vault();
        let old_rvn = vault.profiles["athena"].rvn;
        let old_cmd = vault.profiles["athena"].command_revision;
        // Seed one owned item with a legacy template-ID key.
        vault
            .profiles
            .get_mut("athena")
            .unwrap()
            .items
            .insert(
                "AthenaCharacter:CID_028_Athena_Commando_F".to_string(),
                McpItem {
                    template_id: "AthenaCharacter:CID_028_Athena_Commando_F".to_string(),
                    attributes: json!({"item_seen": true}),
                    quantity: 1,
                },
            );
        let payload = json!({
            "data": {
                "locker": {
                    "outfits": ["CID_028_Athena_Commando_F", "CID_New_Outfit"],
                    "backblings": ["BID_New_Backbling"],
                    "pickaxes": ["Pickaxe_New"]
                }
            }
        });
        let ids = extract_cosmetic_ids(&payload);
        let req = raw_request(payload.clone(), false, Some("14.60"), false);
        let outcome = apply_import_to_vault(&mut vault, ids, &req, |_| Vec::new()).unwrap();
        assert_eq!(outcome.imported_count, 3);
        assert_eq!(outcome.duplicate_count, 1);
        assert_eq!(outcome.skipped_incompatible_count, 0);
        assert_eq!(outcome.category_breakdown.get("AthenaCharacter"), Some(&1));
        assert_eq!(outcome.category_breakdown.get("AthenaBackpack"), Some(&1));
        assert_eq!(outcome.category_breakdown.get("AthenaPickaxe"), Some(&1));
        let athena = &vault.profiles["athena"];
        assert_eq!(athena.rvn, old_rvn + 1);
        assert_eq!(athena.command_revision, old_cmd + 1);
        assert_eq!(outcome.profile_revision, (old_rvn + 1) as i64);

        // Legacy template key preserved; new items use UUID v4 keys.
        assert!(athena.items.contains_key("AthenaCharacter:CID_028_Athena_Commando_F"));
        let imported: Vec<_> = athena
            .items
            .iter()
            .filter(|(_, item)| {
                item.template_id == "AthenaCharacter:CID_New_Outfit"
                    || item.template_id == "AthenaBackpack:BID_New_Backbling"
                    || item.template_id == "AthenaPickaxe:Pickaxe_New"
            })
            .collect();
        assert_eq!(imported.len(), 3);
        for (key, item) in imported {
            let parsed = Uuid::parse_str(key).expect("key must be UUID");
            assert_eq!(parsed.get_version_num(), 4);
            assert_eq!(item.quantity, 1);
            for attr in ["max_level_bonus", "level", "item_seen", "xp", "variants", "favorite"] {
                assert!(item.attributes.get(attr).is_some(), "missing {attr}");
            }
            assert_eq!(item.attributes["max_level_bonus"], 0);
            assert_eq!(item.attributes["level"], 1);
            assert_eq!(item.attributes["item_seen"], true);
            assert_eq!(item.attributes["xp"], 0);
            assert_eq!(item.attributes["favorite"], false);
            assert!(item.attributes["variants"].is_array());
        }

        // Importing the same payload again counts duplicates and leaves rvn unchanged.
        let ids2 = extract_cosmetic_ids(&payload);
        let outcome2 = apply_import_to_vault(&mut vault, ids2, &req, |_| Vec::new()).unwrap();
        assert_eq!(outcome2.imported_count, 0);
        assert_eq!(outcome2.duplicate_count, 4);
        assert_eq!(vault.profiles["athena"].rvn, old_rvn + 1);
    }

    #[test]
    fn overwrite_replaces_cosmetics_but_preserves_locker_and_currency() {
        let mut vault = test_vault();
        vault.vbucks = 7777;
        let athena_before = vault.profiles["athena"].items.clone();
        assert!(athena_before.keys().any(|k| !k.starts_with("CosmeticLocker:") && !k.starts_with("Currency:")));
        assert!(athena_before.contains_key("CosmeticLocker:cosmeticlocker_athena"));
        // Add a currency item to athena to verify currency retention directly.
        vault.profiles.get_mut("athena").unwrap().items.insert(
            "Currency:MtxPurchased".to_string(),
            McpItem {
                template_id: "Currency:MtxPurchased".to_string(),
                attributes: json!({}),
                quantity: 500,
            },
        );
        let common_core_currency = vault.profiles["common_core"].items.get("Currency:MtxPurchased").cloned();
        let payload = json!({"items": ["CID_Only_After_Overwrite"]});
        let ids = extract_cosmetic_ids(&payload);
        let req = raw_request(payload, true, Some("44.10"), false);
        let outcome = apply_import_to_vault(&mut vault, ids, &req, |_| Vec::new()).unwrap();
        assert_eq!(outcome.imported_count, 1);
        assert_eq!(outcome.duplicate_count, 0);
        let athena = &vault.profiles["athena"];
        assert!(athena.items.contains_key("CosmeticLocker:cosmeticlocker_athena"));
        assert!(athena.items.contains_key("Currency:MtxPurchased"));
        assert_eq!(athena.items.get("Currency:MtxPurchased").unwrap().quantity, 500);
        assert_eq!(athena.items.len(), 3, "locker + currency + imported outfit");
        assert!(items_contain_template(&athena.items, "AthenaCharacter:CID_Only_After_Overwrite"));
        assert!(athena.items.values().all(|item| {
            item.template_id.starts_with("CosmeticLocker:")
                || item.template_id.starts_with("Currency:")
                || item.template_id == "AthenaCharacter:CID_Only_After_Overwrite"
        }));
        // Vault-level currency and common_core profile currency are untouched.
        assert_eq!(vault.vbucks, 7777);
        assert_eq!(
            vault.profiles["common_core"].items.get("Currency:MtxPurchased").map(|i| i.quantity),
            common_core_currency.map(|i| i.quantity)
        );
    }

    #[test]
    fn build_filter_skips_kicks_for_14_60_and_keeps_for_44_10() {
        let payload = json!({
            "items": ["CID_Outfit_1", "Shoes_TestShoe", "BID_Back_1"]
        });
        let ids = extract_cosmetic_ids(&payload);
        assert_eq!(ids.len(), 3);

        let mut vault = test_vault();
        let req = raw_request(payload.clone(), true, Some("14.60"), false);
        let outcome = apply_import_to_vault(&mut vault, ids.clone(), &req, |_| Vec::new()).unwrap();
        assert_eq!(outcome.imported_count, 2);
        assert_eq!(outcome.skipped_incompatible_count, 1);
        let athena = &vault.profiles["athena"];
        assert!(!items_contain_template(&athena.items, "AthenaShoe:Shoes_TestShoe"));
        assert!(athena.items.values().all(|item| !item.template_id.starts_with("AthenaShoe:")));
        assert!(items_contain_template(&athena.items, "AthenaCharacter:CID_Outfit_1"));
        assert!(items_contain_template(&athena.items, "AthenaBackpack:BID_Back_1"));
        assert_eq!(outcome.category_breakdown.get("AthenaShoe"), None);

        let mut vault2 = test_vault();
        let req2 = raw_request(payload, true, Some("44.10"), false);
        let outcome2 = apply_import_to_vault(&mut vault2, ids, &req2, |_| Vec::new()).unwrap();
        assert_eq!(outcome2.imported_count, 3);
        assert_eq!(outcome2.skipped_incompatible_count, 0);
        assert_eq!(outcome2.category_breakdown.get("AthenaShoe"), Some(&1));
        assert!(items_contain_template(&vault2.profiles["athena"].items, "AthenaShoe:Shoes_TestShoe"));
    }

    #[tokio::test]
    async fn mock_http_raika_end_to_end_with_vault_store() {
        use crate::db::VaultStore;
        use crate::services::raika_client::{build_raika_http_client, RaikaApiClient, RaikaLookupOutcome};
        use axum::extract::State as AxumState;
        use axum::http::StatusCode;
        use axum::routing::post;
        use axum::{Json, Router};
        use std::sync::{Arc, Mutex};

        #[derive(Clone)]
        struct MockState {
            hits: Arc<Mutex<usize>>,
        }

        async fn create_check(
            AxumState(state): AxumState<MockState>,
            Json(body): Json<Value>,
        ) -> (StatusCode, Json<Value>) {
            *state.hits.lock().unwrap() += 1;
            match body["query"].as_str().unwrap_or("") {
                "unauthorized" => (
                    StatusCode::UNAUTHORIZED,
                    Json(json!({"error": "invalid api key"})),
                ),
                "rate-limited" => (
                    StatusCode::TOO_MANY_REQUESTS,
                    Json(json!({"error": "slow down"})),
                ),
                _ => (
                    StatusCode::OK,
                    Json(json!({
                        "data": {
                            "locker": {
                                "outfits": ["CID_Mock_Outfit"],
                                "items": ["Shoes_Mock_Kicks"]
                            }
                        }
                    })),
                ),
            }
        }

        let mock_state = MockState {
            hits: Arc::new(Mutex::new(0)),
        };
        let app = Router::new()
            .route("/v1/checks", post(create_check))
            .with_state(mock_state.clone());
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let server = tokio::spawn(async move {
            let _ = axum::serve(listener, app).await;
        });

        let mut cfg = ProjectRConfig::default();
        cfg.project.progression_mode = ProgressionMode::Progression;
        cfg.raika_api_key = Some("test-key".to_string());
        cfg.raika_base_url = format!("http://{addr}");
        cfg.raika_check_endpoint = "/v1/checks".to_string();
        let temp_dir = std::env::temp_dir().join(format!(
            "projectr-raika-test-{}",
            Uuid::new_v4()
        ));
        cfg.storage.database_dir = temp_dir.display().to_string();
        cfg.storage.database_file = temp_dir.join("offline_vault.redb").display().to_string();
        let store = VaultStore::open(&cfg).unwrap();
        let client = RaikaApiClient::new(cfg.clone(), build_raika_http_client());

        let err_401 = client.lookup("unauthorized", None).await.unwrap_err();
        assert_eq!(err_401.status, StatusCode::UNAUTHORIZED);
        assert_eq!(err_401.code, "raika_unauthorized");
        let err_429 = client.lookup("rate-limited", None).await.unwrap_err();
        assert_eq!(err_429.status, StatusCode::TOO_MANY_REQUESTS);
        assert_eq!(err_429.code, "raika_rate_limited");

        let RaikaLookupOutcome::Import(payload) = client.lookup("good", None).await.unwrap() else {
            panic!("expected import payload");
        };
        let extracted = extract_cosmetic_ids(&payload);
        assert_eq!(extracted.len(), 2);
        let req = raw_request(payload.clone(), false, Some("14.60"), false);
        let mut first_outcome = None;
        store
            .mutate_account("MockAccount", |vault| {
                let outcome = apply_import_to_vault(vault, extracted.clone(), &req, |_| Vec::new())?;
                first_outcome = Some(outcome);
                Ok(())
            })
            .unwrap();
        let first = first_outcome.unwrap();
        assert_eq!(first.imported_count, 1);
        assert_eq!(first.skipped_incompatible_count, 1);
        let vault = store.get_account("MockAccount").unwrap();
        let athena = &vault.profiles["athena"];
        assert!(items_contain_template(&athena.items, "AthenaCharacter:CID_Mock_Outfit"));
        assert!(!items_contain_template(&athena.items, "AthenaShoe:Shoes_Mock_Kicks"));
        assert!(athena.items.contains_key("CosmeticLocker:cosmeticlocker_athena"));
        let rvn_after_first = athena.rvn;

        // Merge again: duplicate is skipped, no revision bump.
        let mut second_outcome = None;
        store
            .mutate_account("MockAccount", |vault| {
                let outcome = apply_import_to_vault(vault, extracted.clone(), &req, |_| Vec::new())?;
                second_outcome = Some(outcome);
                Ok(())
            })
            .unwrap();
        let second = second_outcome.unwrap();
        assert_eq!(second.imported_count, 0);
        assert_eq!(second.duplicate_count, 1);
        assert_eq!(store.get_account("MockAccount").unwrap().profiles["athena"].rvn, rvn_after_first);

        // Overwrite with a new outfit keeps the locker and clears the old outfit.
        let overwrite_payload = json!({"items": ["CID_Replacement_Outfit"]});
        let overwrite_ids = extract_cosmetic_ids(&overwrite_payload);
        let overwrite_req = raw_request(overwrite_payload, true, Some("44.10"), false);
        let mut third_outcome = None;
        store
            .mutate_account("MockAccount", |vault| {
                let outcome = apply_import_to_vault(vault, overwrite_ids.clone(), &overwrite_req, |_| Vec::new())?;
                third_outcome = Some(outcome);
                Ok(())
            })
            .unwrap();
        let third = third_outcome.unwrap();
        assert_eq!(third.imported_count, 1);
        assert_eq!(third.profile_revision as u64, rvn_after_first + 1);
        let final_vault = store.get_account("MockAccount").unwrap();
        let final_athena = &final_vault.profiles["athena"];
        assert!(final_athena.items.contains_key("CosmeticLocker:cosmeticlocker_athena"));
        assert!(items_contain_template(&final_athena.items, "AthenaCharacter:CID_Replacement_Outfit"));
        assert!(!items_contain_template(&final_athena.items, "AthenaCharacter:CID_Mock_Outfit"));

        assert_eq!(*mock_state.hits.lock().unwrap(), 3);
        server.abort();
        drop(store);
        let _ = std::fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn grant_variants_populates_attributes_from_provider() {
        let mut vault = test_vault();
        let payload = json!({"items": ["CID_028_Athena_Commando_F_RenegadeRaider"]});
        let ids = extract_cosmetic_ids(&payload);
        let req = raw_request(payload, true, Some("44.10"), true);
        let outcome = apply_import_to_vault(&mut vault, ids, &req, |tid| {
            assert!(tid.starts_with("AthenaCharacter:"));
            vec![VariantSelection {
                channel: "Material".to_string(),
                active: "Checkered".to_string(),
                owned: vec!["Default".to_string(), "Checkered".to_string()],
            }]
        })
        .unwrap();
        assert_eq!(outcome.imported_count, 1);
        let item = vault.profiles["athena"]
            .items
            .values()
            .find(|i| i.template_id == "AthenaCharacter:CID_028_Athena_Commando_F_RenegadeRaider")
            .unwrap();
        assert_eq!(item.attributes["variants"][0]["channel"], "Material");
        assert_eq!(item.attributes["variants"][0]["active"], "Checkered");
        assert_eq!(item.attributes["variants"][0]["owned"][1], "Checkered");
    }
}
