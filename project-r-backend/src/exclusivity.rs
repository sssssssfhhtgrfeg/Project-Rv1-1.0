use project_r_shared::{AccountVault, VariantSelection};
use serde_json::json;

const BLACK_RICH: &str = "RichColor.0000000000000000000000003F800000";

fn bare_id(template_id: &str) -> String {
    template_id
        .trim()
        .rsplit(':')
        .next()
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase()
}

fn lock(channel: &str, active: &str) -> VariantSelection {
    VariantSelection {
        channel: channel.to_string(),
        active: active.to_string(),
        owned: vec![active.to_string()],
    }
}

fn progressive_stages(active_stage: usize, stage_count: usize) -> VariantSelection {
    VariantSelection {
        channel: "Progressive".to_string(),
        active: format!("Stage{active_stage}"),
        owned: (1..=stage_count).map(|i| format!("Stage{i}")).collect(),
    }
}

fn rich_black(channel: &str) -> VariantSelection {
    VariantSelection {
        channel: channel.to_string(),
        active: BLACK_RICH.to_string(),
        owned: vec![BLACK_RICH.to_string()],
    }
}

fn brella_rich_black(channel: &str) -> VariantSelection {
    // Build-A-Brella colours are token-owned: the bare "RichColor" style unlocks the channel.
    VariantSelection {
        channel: channel.to_string(),
        active: BLACK_RICH.to_string(),
        owned: vec!["RichColor".to_string()],
    }
}

fn kept_arena_wrap(bare: &str) -> bool {
    matches!(
        bare,
        "wrap_489_comp20c" | "wrap_521_comp21f" | "wrap_comp22f" | "wrap_comp23f"
    )
}

pub fn is_removed(template_id: &str) -> bool {
    let bare = bare_id(template_id);
    if bare.is_empty() {
        return false;
    }
    if matches!(bare.as_str(), "emoji_s12_ego" | "emoticon_rivalry2") {
        return true;
    }
    if crate::competitive::is_tournament_held(template_id) {
        return true;
    }
    if crate::competitive::is_removed_share_the_love(template_id) {
        return true;
    }
    let lower = template_id.trim().to_ascii_lowercase();
    if lower.starts_with("athenaitemwrap:") || lower.starts_with("athenaitemwrap") {
        if bare.contains("comp") && bare.starts_with("wrap_") && !kept_arena_wrap(&bare) {
            return true;
        }
    }
    if let Some(rest) = bare.strip_prefix("influencerbanner") {
        if !rest.is_empty() && rest.chars().all(|c| c.is_ascii_digit()) {
            return !matches!(bare.as_str(), "influencerbanner38" | "otherbanner59");
        }
    }
    false
}

/// Returns the exact locked variants for a template. `Some(vec![])` means the
/// item stays at its default style (ranked/cup items with no Unreal style).
pub fn locked_variants(template_id: &str) -> Option<Vec<VariantSelection>> {
    let bare = bare_id(template_id);
    if bare.is_empty() {
        return None;
    }

    if bare == "cid_695_athena_commando_f_desertopscamo" {
        return Some(vec![
            lock("Hair", "Color.016"),
            lock("Emissive", "Emissive3"),
            lock("ClothingColor", "Color.005"),
            lock("Pattern", "Color.002"),
            lock("Material", "Mat24"),
            lock("Particle", "Particle1"),
            lock("Parts", "Stage11"),
            lock("JerseyColor", "Mat16"),
            lock("Mesh", "Color.010"),
            lock("Progressive", "Stage5"),
            rich_black("RichColor"),
        ]);
    }

    if bare == "umbrella_buildabrella" {
        return Some(vec![
            lock("Mesh", "Stage9"),
            lock("Progressive", "Stage17"),
            lock("Parts", "Mat8"),
            lock("Material", "Mat19"),
            brella_rich_black("RichColor"),
            brella_rich_black("RichColor2"),
            brella_rich_black("RichColor3"),
            brella_rich_black("RichColor4"),
            brella_rich_black("RichColor5"),
            brella_rich_black("RichColor6"),
        ]);
    }

    // Chapter 2 Season 2 golden edit styles: every stage is owned and the
    // golden stage is active (TNTina Stage7; the others Stage4).
    match bare.as_str() {
        "cid_691_athena_commando_f_tntina" | "bid_437_tntina" => {
            return Some(vec![progressive_stages(7, 7)]);
        }
        "cid_692_athena_commando_m_henchmantough"
        | "cid_693_athena_commando_m_buffcat"
        | "cid_690_athena_commando_f_photographer"
        | "cid_694_athena_commando_m_catburglar"
        | "bid_478_henchmantough"
        | "bid_477_buffcat"
        | "bid_473_photographer"
        | "bid_479_catburglar"
        | "cid_701_athena_commando_m_bananaagent"
        | "cid_566_athena_commando_m_crazyeight" => {
            return Some(vec![progressive_stages(4, 4)]);
        }
        _ => {}
    }
    if bare == "pickaxe_id_336_tntinafemale" {
        return Some(vec![lock("Mesh", "Stage3")]);
    }
    if bare == "pickaxe_id_364_photographerfemale1h" {
        return Some(vec![lock("Particle", "Particle3")]);
    }
    if matches!(
        bare.as_str(),
        "glider_id_197_henchmanmale"
            | "glider_id_200_photographerfemale"
            | "glider_id_201_tntinafemale"
    ) {
        return Some(vec![lock("Particle", "Particle3")]);
    }

    // Showdown C7S2: Team Ice King only; strip Frost-Ready Foundation.
    if bare == "character_briskreign" {
        return Some(vec![lock("Progressive", "Stage4")]);
    }
    if bare == "character_foundkelp_bolt" {
        return Some(vec![VariantSelection {
            channel: "Progressive".to_string(),
            active: "Stage1".to_string(),
            owned: ["Stage1", "Stage2", "Stage4", "Stage5", "Stage6", "Stage7"]
                .iter()
                .map(|s| s.to_string())
                .collect(),
        }]);
    }

    // Modern cumulative Ranked styles: all tier variants owned, active = Unreal / peak.
    // Permanent Chapter 2 & 3 Battle Pass styles (Kymera, Toona Fish, Omni Sword, Snap)
    // keep every unlocked channel.
    if let Some(full) = crate::competitive::locked_competitive_variants(template_id) {
        return Some(full);
    }
    if bare.contains("ranked") {
        return Some(Vec::new());
    }

    None
}

/// Enforce removal and style-locking rules on a vault in place. Returns true
/// when anything changed.
pub fn sanitize_vault(vault: &mut AccountVault) -> bool {
    let mut changed = false;
    let unlock_all = vault.progression_mode == project_r_shared::ProgressionMode::UnlockAll;
    if let Some(athena) = vault.profiles.get_mut("athena") {
        let before = athena.items.len();
        athena.items.retain(|_, item| !is_removed(&item.template_id));
        if athena.items.len() != before {
            changed = true;
        }
        if unlock_all && crate::competitive::ensure_competitive_items(athena) {
            changed = true;
        }
        for item in athena.items.values_mut() {
            let Some(locked) = locked_variants(&item.template_id) else {
                continue;
            };
            let locked_value = json!(locked);
            if item.attributes.get("variants") != Some(&locked_value) {
                if let Some(obj) = item.attributes.as_object_mut() {
                    obj.insert("variants".to_string(), locked_value);
                    changed = true;
                }
            }
        }
    }
    if crate::competitive::ensure_competitive_state(vault) {
        changed = true;
    }
    let attrs_value = crate::competitive::competitive_attributes(vault);
    for pid in ["athena", "common_core"] {
        if let Some(profile) = vault.profiles.get_mut(pid) {
            if crate::competitive::apply_profile_attributes_value(profile, &attrs_value) {
                changed = true;
            }
        }
    }
    if changed {
        if let Some(athena) = vault.profiles.get_mut("athena") {
            athena.rvn += 1;
            athena.command_revision += 1;
            athena.updated = chrono::Utc::now();
        }
    }
    changed
}

/// Sanitize an exported JSON profile object (athena response from MCP / QueryProfile).
pub fn sanitize_profile_value(profile: &mut serde_json::Value, vault: &AccountVault) {
    if let Some(items) = profile.get_mut("items").and_then(|v| v.as_object_mut()) {
        items.retain(|_, item| {
            let tid = item.get("templateId").and_then(|v| v.as_str()).unwrap_or("");
            !is_removed(tid)
        });
        for item in items.values_mut() {
            let tid = item
                .get("templateId")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let Some(locked) = locked_variants(&tid) else {
                continue;
            };
            if let Some(attrs) = item.get_mut("attributes").and_then(|v| v.as_object_mut()) {
                attrs.insert("variants".to_string(), json!(locked));
            }
        }
        // Ensure every max-rank Ranked / Arena / FNCS reward exists in the exported profile.
        for tid in crate::competitive::forced_competitive_template_ids() {
            if items.contains_key(&tid) {
                continue;
            }
            let variants = locked_variants(&tid).unwrap_or_default();
            let attributes = if variants.is_empty() {
                json!({ "item_seen": true, "source": "competitive_max_rank" })
            } else {
                json!({ "item_seen": true, "source": "competitive_max_rank", "variants": variants })
            };
            items.insert(
                tid.clone(),
                json!({
                    "templateId": tid,
                    "attributes": attributes,
                    "quantity": 1
                }),
            );
        }
    }
    crate::competitive::force_profile_value_attributes(profile, vault);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn maya_and_brella_are_black_locked() {
        let maya = locked_variants("AthenaCharacter:CID_695_Athena_Commando_F_DesertOpsCamo").unwrap();
        assert!(maya
            .iter()
            .any(|v| v.channel == "RichColor" && v.active == BLACK_RICH));
        assert!(maya
            .iter()
            .any(|v| v.channel == "Parts" && v.active == "Stage11"));
        let brella = locked_variants("AthenaGlider:Umbrella_BuildABrella").unwrap();
        assert_eq!(
            brella
                .iter()
                .filter(|v| v.channel.starts_with("RichColor"))
                .count(),
            6
        );
        assert!(brella
            .iter()
            .all(|v| !v.channel.starts_with("RichColor") || v.active == BLACK_RICH));
    }

    #[test]
    fn removes_ghost_foundation_and_extra_arena_wraps() {
        assert!(is_removed("AthenaEmoji:Emoji_S12_Ego"));
        assert!(is_removed("AthenaEmoji:Emoticon_Rivalry2"));
        assert!(is_removed("AthenaItemWrap:Wrap_Comp23A"));
        assert!(is_removed("AthenaItemWrap:Wrap_Comp24"));
        assert!(!is_removed("AthenaItemWrap:Wrap_Comp23F"));
        assert!(!is_removed("AthenaItemWrap:Wrap_489_Comp20C"));
        assert!(is_removed("BannerToken:InfluencerBanner1"));
        assert!(!is_removed("BannerToken:InfluencerBanner38"));
        assert!(!is_removed("BannerToken:OtherBanner59"));
    }

    #[test]
    fn ranked_cumulative_variants_keep_unreal_active() {
        let phantom = locked_variants("AthenaCharacter:Character_RankedPhantom").unwrap();
        assert_eq!(phantom.len(), 1);
        assert_eq!(phantom[0].active, "Mat4");
        assert_eq!(phantom[0].owned, vec!["Mat1", "Mat2", "Mat3", "Mat4"]);
        let lcp = locked_variants("AthenaCharacter:Character_RankedShade").unwrap();
        assert_eq!(lcp[0].active, "Mat3");
        assert_eq!(lcp[0].owned.len(), 4);
        let other = locked_variants("AthenaGlider:Umbrella_RankedTandem").unwrap();
        assert_eq!(other[0].owned.len(), 3);
        let kymera = locked_variants("AthenaCharacter:CID_A_110_Athena_Commando_M_AlienTrooper").unwrap();
        assert!(kymera.iter().any(|v| v.channel == "Progressive" && v.owned.len() == 7));
    }

    #[test]
    fn share_the_love_keeps_only_champion_finals_spray() {
        for id in [
            "AthenaSpray:SPID_085_ShareTheLove_A",
            "AthenaSpray:SPID_086_ShareTheLove_B",
            "AthenaSpray:SPID_087_ShareTheLove_C",
            "AthenaSpray:SPID_088_ShareTheLove_D",
        ] {
            assert!(is_removed(id));
        }
        assert!(!is_removed("AthenaSpray:SPID_089_ShareTheLove_E"));
    }

    #[test]
    fn sanitize_vault_grants_ranked_and_strips_duplicates() {
        let mut vault = crate::catalog::build_default_vault(
            "ProjectR_OfflineUser",
            "Tester",
            project_r_shared::ProgressionMode::UnlockAll,
            0,
            0,
        );
        for id in [
            "AthenaItemWrap:Wrap_Comp23A",
            "AthenaItemWrap:Wrap_Comp23F",
            "AthenaSpray:SPID_085_ShareTheLove_A",
            "AthenaSpray:SPID_089_ShareTheLove_E",
        ] {
            vault.profiles.get_mut("athena").unwrap().items.insert(
                id.to_string(),
                project_r_shared::McpItem {
                    template_id: id.to_string(),
                    attributes: json!({}),
                    quantity: 1,
                },
            );
        }
        assert!(sanitize_vault(&mut vault));
        let athena = vault.profiles.get("athena").unwrap();
        assert!(athena.items.contains_key("AthenaSpray:SPID_089_ShareTheLove_E"));
        assert!(!athena.items.contains_key("AthenaSpray:SPID_085_ShareTheLove_A"));
        assert!(athena.items.contains_key("AthenaItemWrap:Wrap_Comp23F"));
        assert!(athena.items.contains_key("AthenaItemWrap:Wrap_RankedTrooper"));
        assert!(athena
            .items
            .contains_key("AthenaCharacter:CID_A_110_Athena_Commando_M_AlienTrooper"));
        assert!(athena
            .items
            .contains_key("AthenaPickaxe:Pickaxe_ID_768_CyberArmorFemale"));
        let kymera = athena
            .items
            .get("AthenaCharacter:CID_A_110_Athena_Commando_M_AlienTrooper")
            .unwrap();
        assert_eq!(kymera.attributes["variants"][0]["owned"].as_array().unwrap().len(), 7);
        let phantom = athena.items.get("AthenaCharacter:Character_RankedPhantom").unwrap();
        assert_eq!(phantom.attributes["variants"][0]["owned"].as_array().unwrap().len(), 4);
        let attrs = &athena.stats["attributes"];
        assert_eq!(attrs["ranked_rank"], json!("Unreal #1"));
        assert_eq!(attrs["arena_hype"], json!(10_000));
        let snapshot = serde_json::to_value(athena).unwrap();
        let mut exported = json!({ "items": snapshot["items"], "stats": snapshot["stats"] });
        sanitize_profile_value(&mut exported, &vault);
        assert_eq!(exported["stats"]["attributes"]["ranked_rank"], json!("Unreal #1"));
        assert!(exported["items"].get("AthenaSpray:SPID_089_ShareTheLove_E").is_some());
    }
}
