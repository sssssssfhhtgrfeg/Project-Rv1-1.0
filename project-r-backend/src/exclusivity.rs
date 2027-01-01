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

    if matches!(
        bare.as_str(),
        "cid_692_athena_commando_m_henchmantough"
            | "cid_691_athena_commando_f_tntina"
            | "cid_693_athena_commando_m_buffcat"
            | "cid_690_athena_commando_f_photographer"
            | "cid_694_athena_commando_m_catburglar"
            | "bid_478_henchmantough"
            | "bid_437_tntina"
            | "bid_477_buffcat"
            | "bid_473_photographer"
            | "bid_479_catburglar"
    ) {
        return Some(vec![lock("Progressive", "Stage3")]);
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

    // Ranked / Ranked Cup items: Unreal style only where it exists.
    let ranked = match bare.as_str() {
        "character_rankedphantom" => Some(("Material", "Mat4")),
        "backpack_rankedphantom" => Some(("Material", "Mat4")),
        "pickaxe_rankedphantom" => Some(("Particle", "Particle4")),
        "character_rankedshade" => Some(("Material", "Mat3")),
        "backpack_rankedshade" => Some(("Particle", "Particle3")),
        "pickaxe_rankedshade" => Some(("Particle", "Particle3")),
        "umbrella_rankedaurum" | "umbrella_rankedfaction" | "umbrella_rankedpantheon" => {
            Some(("Particle", "Particle8"))
        }
        _ => None,
    };
    if let Some((channel, active)) = ranked {
        return Some(vec![lock(channel, active)]);
    }
    if bare.contains("ranked") {
        return Some(Vec::new());
    }

    None
}

/// Enforce removal and style-locking rules on a vault in place. Returns true
/// when anything changed.
pub fn sanitize_vault(vault: &mut AccountVault) -> bool {
    let Some(athena) = vault.profiles.get_mut("athena") else {
        return false;
    };
    let mut changed = false;
    let before = athena.items.len();
    athena.items.retain(|_, item| !is_removed(&item.template_id));
    if athena.items.len() != before {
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
    if changed {
        athena.rvn += 1;
        athena.command_revision += 1;
        athena.updated = chrono::Utc::now();
    }
    changed
}

/// Sanitize an exported JSON profile object (athena response from MCP).
pub fn sanitize_profile_value(profile: &mut serde_json::Value) {
    let Some(items) = profile.get_mut("items").and_then(|v| v.as_object_mut()) else {
        return;
    };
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
    fn ranked_only_unreal() {
        let phantom = locked_variants("AthenaCharacter:Character_RankedPhantom").unwrap();
        assert_eq!(phantom.len(), 1);
        assert_eq!(phantom[0].active, "Mat4");
        let lcp = locked_variants("AthenaCharacter:Character_RankedShade").unwrap();
        assert_eq!(lcp[0].active, "Mat3");
        let other = locked_variants("AthenaGlider:Umbrella_RankedTandem").unwrap();
        assert!(other.is_empty());
    }
}
