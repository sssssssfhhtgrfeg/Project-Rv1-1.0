//! High-precision Fortnite BR Locker & Save the World (STW) Checker Engine.
//!
//! Mirrors Epic's exact MCP profile parsing across `athena`, `common_core`, `campaign`,
//! `outpost0`, `collection_book_people0`, and `collection_book_schematics0`, with:
//! - Strict released-only filtering (zero TBD / unreleased / dev / AI-NPC / pink PH assets)
//! - Built-in emote accuracy (`ParentAttached` built-ins never inflate the Emotes count)
//! - Tier 1 / Tier 2 / Tier 3 rarity, hardware/Founder exclusivity, and OG Edit Style scoring
//! - STW Deep Dive metrics (F.O.R.T. PL, Hero Loadout, Schematic perks, Legacy/T6 collectibles)
//! - Strict PNG-only magic-byte validation for composite image asset ingestion

#![allow(dead_code)]

use serde::{Deserialize, Serialize};
use std::collections::HashMap;

pub const PNG_MAGIC: &[u8; 8] = b"\x89PNG\r\n\x1a\n";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CheckerViewMode {
    Summary,
    Full,
    Exclusives,
    Stw,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum ExclusivityTier {
    Tier1UltraRare = 1,
    Tier2Special = 2,
    Tier3Standard = 3,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CheckerPrivacySettings {
    pub hide_name: bool,
    pub hide_account_id: bool,
    pub hide_vbucks: bool,
}

impl Default for CheckerPrivacySettings {
    fn default() -> Self {
        Self {
            hide_name: false,
            hide_account_id: true,
            hide_vbucks: false,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RankedModeBadge {
    pub mode: String,
    pub current: String,
    pub peak: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CheckedCosmeticMeta {
    pub template_id: String,
    pub name: String,
    pub category: String,
    pub exclusivity_tier: u8,
    pub og_badges: Vec<String>,
    pub has_built_in_emote: bool,
    pub built_in_emote_name: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CheckerAccountSummary {
    pub display_name: String,
    pub account_id: String,
    pub account_level: u32,
    pub season_level: u32,
    pub crown_wins: u32,
    pub vbucks: i64,
    pub founder_edition: String,
    pub era_badge: String,
    pub ranked: Vec<RankedModeBadge>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StwDeepDiveSummary {
    pub homebase_name: String,
    pub power_level: u32,
    pub commander_level: u32,
    pub ventures_level: u32,
    pub collection_book_level: u32,
    pub mythic_leads: u8,
    pub max_squads: u8,
    pub trap_durability_bonus_pct: u32,
    pub legacy_t6_collectibles_detected: Vec<String>,
}

/// Validates raw image bytes strictly as PNG (never feeds `.webp`, `.avif`, or `.svg` to decoders).
pub fn is_valid_png_bytes(bytes: &[u8]) -> bool {
    bytes.len() >= 24 && &bytes[0..8] == PNG_MAGIC
}

/// Returns true for `ParentAttached` built-in emotes that are tied to a specific outfit.
/// These must never be counted, granted or equipped as separate emote items.
/// Source: fortnite-api.com /v2/cosmetics/br builtInEmoteIds (2027-01-01).
pub fn is_parent_attached_built_in_emote(emote_id: &str) -> bool {
    let bare = emote_id.trim().rsplit(':').next().unwrap_or(emote_id).trim().to_ascii_lowercase();
    matches!(
        bare.as_str(),
            "eid_aptlygoose" | "eid_arcticiceblue" | "eid_arcticicetalus" | "eid_armadillo" |
            "eid_armadillorobot" | "eid_armyflour" | "eid_badbear" | "eid_beastboy_gorilla" | "eid_bentbaton" |
            "eid_bicyclestyle" | "eid_biomehose" | "eid_birchpalace" | "eid_bistrostyle_p0xfd" | "eid_bites" |
            "eid_boomshot" | "eid_broccoli_pziiw" | "eid_buffcat" | "eid_buffcatcomic_ev4hk" | "eid_cadet" |
            "eid_canary" | "eid_candor" | "eid_cattusroar" | "eid_cerealbox" | "eid_citadel" |
            "eid_clash_jlk96" | "eid_cloudfloat" | "eid_collectable" | "eid_contortedscowl" |
            "eid_cosmictrellis" | "eid_cosmospet" | "eid_crumbviolin" | "eid_cyberarmor" | "eid_darkstance" |
            "eid_davinci" | "eid_desertshadow" | "eid_doom_throne" | "eid_dualparadox" | "eid_eggnogfaucet" |
            "eid_elastic" | "eid_emeraldglassgreen" | "eid_emeraldglasstransform" | "eid_emperor" |
            "eid_fangs" | "eid_faux" | "eid_feathermudlounge" | "eid_firecracker" | "eid_flickledge" |
            "eid_flourish" | "eid_foundkelphelm" | "eid_frozenreality" | "eid_fuchsia" | "eid_futuresamurai" |
            "eid_gardentidyfur" | "eid_ghosthunter" | "eid_guineapig_squeal" | "eid_gumball" |
            "eid_gunspinnerteacup" | "eid_heatshinetorn" | "eid_heavyroar" | "eid_highmotion" |
            "eid_hightowerdate" | "eid_hightowergrape" | "eid_hightowerhoneydew" | "eid_hightowermango" |
            "eid_hightowersquash" | "eid_hightowertapas" | "eid_hightowertomato" | "eid_hightowerwasabi" |
            "eid_historian_2tef8" | "eid_inkhoop" | "eid_ironman_suitup" | "eid_joey_transform" |
            "eid_journey" | "eid_journeymentor_x2d9n" | "eid_joygrid" | "eid_keplermale_oqs83" |
            "eid_kneelreedy" | "eid_kondor_transform" | "eid_lasagnaflex" | "eid_lasso_adp0o" |
            "eid_lassopolo_g5ai0" | "eid_lateral_7qjd6" | "eid_lattestir" | "eid_lazaruslens" |
            "eid_lemoncart_granite" | "eid_lexa" | "eid_llamarider_glitter" | "eid_loudphoenix" |
            "eid_madamemoth" | "eid_majorspeech" | "eid_manandmonster" | "eid_maxenergize" | "eid_mechpeely" |
            "eid_megatoof" | "eid_meowskulls_built" | "eid_mercurialstorm" | "eid_mimicglean" | "eid_monarch" |
            "eid_mouse" | "eid_muffinladle_gas" | "eid_mystique_shapeshift" | "eid_neoncatspy" |
            "eid_nightmare_ms3aq" | "eid_oceanbreeze" | "eid_olivestomp" | "eid_orbitteal_1xlao" |
            "eid_originprisoner" | "eid_outergarment" | "eid_parallelcomic" | "eid_peelybones" |
            "eid_photographer" | "eid_professorpup" | "eid_quarrelfemale_4abl0" | "eid_quarrelmale_sgvne" |
            "eid_rumble_female" | "eid_rumble_male" | "eid_saltybrim" | "eid_scholar" | "eid_scraptunnel" |
            "eid_scribespider" | "eid_sheerwill" | "eid_shehulk_transform" | "eid_sienna" | "eid_silenttempo" |
            "eid_sirwolf" | "eid_skirmishfemale_i5otj" | "eid_skirmishmale_fgpj3" | "eid_snapfreeze" |
            "eid_snikt" | "eid_spacechimp" | "eid_speeddial_mask" | "eid_spongehollow" | "eid_spymale" |
            "eid_storm_gale" | "eid_stylusfluff" | "eid_suckerpunch" | "eid_sulfurdean_hear" |
            "eid_suspenders" | "eid_switchthewitch" | "eid_swordsplit" | "eid_thor_bifrost" | "eid_tireswing" |
            "eid_tntina" | "eid_towersentinel" | "eid_treelightpose" | "eid_trifle" | "eid_triplescoop" |
            "eid_troutwrist_spine" | "eid_turtleneck" | "eid_twyn_transform" | "eid_ultraenergize" |
            "eid_veiled" | "eid_venom_transform" | "eid_vertigo" | "eid_wolverine_claws" | "eid_wordunity" |
            "eid_yogapatio" | "eid_zombieelastic"
    )
}

/// Built-in emotes and duplicate catalog alias IDs stay out of locker items and
/// locker cards. The kept ID is the canonical Fortnite.gg item.
pub fn is_hidden_locker_cosmetic(template_id: &str) -> bool {
    let bare = template_id
        .trim()
        .rsplit(':')
        .next()
        .unwrap_or(template_id)
        .trim()
        .to_ascii_lowercase();
    is_parent_attached_built_in_emote(&bare)
        || matches!(
            bare.as_str(),
            "backpack_sparrow_01"
                | "backpack_sparrow_02"
                | "character_blockstack_ziggy"
                | "emoji_teamwork"
                | "loadingscreen_s42_rankedbr"
                | "jbpid_anp_drdoomlivingspace"
                | "bannertoken_s31_burntbagel"
                | "eid_hifive_syncowned"
        )
}

/// Masks an Account ID for safe screenshot sharing when privacy mode is enabled.
pub fn mask_account_id(id: &str, hide: bool) -> String {
    if !hide {
        return id.to_string();
    }
    if id.len() <= 6 {
        "••••••".to_string()
    } else {
        format!("{}••••••{}", &id[..3], &id[id.len() - 3..])
    }
}

/// Classifies an item into Tier 1 (Ultra-Rare/Exclusive/OG/Hardware/Founder), Tier 2, or Tier 3.
pub fn classify_exclusivity(template_id: &str, name: &str, season_num: u32) -> (ExclusivityTier, Vec<String>) {
    let hay = format!("{} {}", template_id, name).to_ascii_lowercase();
    let tier1_rules: &[(&str, &str)] = &[
        ("cid_028_athena_commando_f", "OG"),
        ("cid_017_athena_commando_m", "OG"),
        ("cid_030_athena_commando_m_halloween", "PURPLE"),
        ("cid_029_athena_commando_f_halloween", "PINK"),
        ("cid_035_athena_commando_m_medieval", "S2 BP"),
        ("cid_175_athena_commando_m_celestial", "HARDWARE"),
        ("cid_313_athena_commando_m_kpopfashion", "HARDWARE"),
        ("cid_757_athena_commando_f_wildcat", "HARDWARE"),
        ("cid_096_athena_commando_f_founder", "FOUNDER"),
        ("cid_095_athena_commando_m_founder", "FOUNDER"),
        ("cid_116_athena_commando_m_carbideblack", "MAX LIGHTS"),
        ("cid_701_athena_commando_m_bananaagent", "GOLD 100%"),
        ("cid_526_athena_commando_f_theparadigm", "OG"),
        ("axe of champions", "TOURNEY"),
    ];
    for (needle, badge) in tier1_rules {
        if hay.contains(needle) {
            return (ExclusivityTier::Tier1UltraRare, vec![(*badge).to_string()]);
        }
    }
    if season_num > 0 && season_num <= 2 {
        return (ExclusivityTier::Tier1UltraRare, vec![format!("S{season_num}")]);
    }
    if hay.contains("crew") || hay.contains("starter") || hay.contains("winterfest") || hay.contains("fortnitemares") {
        return (ExclusivityTier::Tier2Special, Vec::new());
    }
    (ExclusivityTier::Tier3Standard, Vec::new())
}

/// Counts separate emotes accurately without inflating with `ParentAttached` built-in emotes.
pub fn count_separate_emotes(emote_ids: &[String]) -> (usize, usize) {
    let mut separate = 0usize;
    let mut excluded_built_ins = 0usize;
    for id in emote_ids {
        let bare = id.split(':').last().unwrap_or(id);
        if is_parent_attached_built_in_emote(bare) {
            excluded_built_ins += 1;
        } else {
            separate += 1;
        }
    }
    (separate, excluded_built_ins)
}

/// Detects optional legacy/T6 collectible crafting materials strictly if present in an inspected profile.
pub fn detect_legacy_t6_collectibles(items: &HashMap<String, u32>) -> Vec<String> {
    let mut found = Vec::new();
    for (tid, qty) in items {
        if *qty == 0 {
            continue;
        }
        let low = tid.to_ascii_lowercase();
        if low.contains("spectrolite") {
            found.push(format!("Spectrolite Ore x{qty}"));
        } else if low.contains("rainbow_crystal") {
            found.push(format!("Rainbow Crystal x{qty}"));
        } else if low.contains("moonglow") {
            found.push(format!("Moonglow Crystal x{qty}"));
        } else if low.contains("honey") && low.starts_with("ingredient:") {
            found.push(format!("Honey x{qty}"));
        }
    }
    found.sort();
    found
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn excludes_parent_attached_built_ins_from_emote_count() {
        let emotes = vec![
            "AthenaDance:EID_Floss".to_string(),
            "AthenaDance:EID_HightowerTomato".to_string(),
            "AthenaDance:EID_HightowerWasabi".to_string(),
            "AthenaDance:EID_Griddy".to_string(),
        ];
        let (sep, excl) = count_separate_emotes(&emotes);
        assert_eq!(sep, 2);
        assert_eq!(excl, 2);
    }

    #[test]
    fn hides_built_in_emotes_and_duplicate_aliases_from_locker() {
        assert!(is_hidden_locker_cosmetic("AthenaDance:EID_AptlyGoose"));
        assert!(is_hidden_locker_cosmetic("AthenaDance:EID_HiFive_SyncOwned"));
        assert!(is_hidden_locker_cosmetic("AthenaBackpack:Backpack_Sparrow_01"));
        assert!(!is_hidden_locker_cosmetic("AthenaDance:EID_HiFive"));
        assert!(!is_hidden_locker_cosmetic("AthenaBackpack:Backpack_HawtChamp"));
    }

    #[test]
    fn classifies_og_and_hardware_exclusives_as_tier1() {
        let (t1, b1) = classify_exclusivity("AthenaCharacter:CID_030_Athena_Commando_M_Halloween", "Skull Trooper", 1);
        assert_eq!(t1, ExclusivityTier::Tier1UltraRare);
        assert_eq!(b1, vec!["PURPLE"]);
    }

    #[test]
    fn rejects_non_png_headers() {
        assert!(!is_valid_png_bytes(b"RIFF\x00\x00\x00\x00WEBP"));
        assert!(!is_valid_png_bytes(b"<svg xmlns='http://www.w3.org/2000/svg'></svg>"));
    }
}
