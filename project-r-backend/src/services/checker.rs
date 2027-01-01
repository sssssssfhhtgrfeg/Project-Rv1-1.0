//! Lossless 28-Category MCP Profile Engine (19 Locker + 9 Save the World).
//!
//! Merges `athena`, `common_core`, `campaign`, `collection_book_people0`, and
//! `collection_book_schematics0` so zero `templateId` entries are ever dropped.

#![allow(dead_code)]

use serde::{Deserialize, Serialize};
use std::collections::HashMap;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum LosslessCategory {
    // 19 Locker Types
    Outfits,
    BackBlings,
    Pickaxes,
    Gliders,
    Contrails,
    Emotes,
    Sprays,
    Emoticons,
    Toys,
    Wraps,
    LobbyMusic,
    LoadingScreens,
    Kicks,
    JamTracks,
    Instruments,
    Vehicles,
    Lego,
    Banners,
    OtherLocker,
    // 9 STW Types
    StwHeroes,
    StwLeadSurvivors,
    StwSurvivors,
    StwDefenders,
    StwRanged,
    StwMelee,
    StwTraps,
    StwResourcesLlamas,
    OtherStw,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum OwnershipState {
    Owned,
    Slotted,
    OwnedAndSlotted,
    Missing,
}

/// Strips STW evolution/tier suffixes (`_SR_Ore_T05`, `_VR_Crystal_T04`, `_C_T01`, etc.).
pub fn normalize_stw_asset_id(raw_template_id: &str) -> String {
    let bare = raw_template_id
        .split_once(':')
        .map(|(_, id)| id)
        .unwrap_or(raw_template_id);
    let mut s = bare.to_string();
    for suffix in [
        "_SR_Ore_T05", "_SR_Crystal_T05", "_VR_Ore_T04", "_VR_Crystal_T04",
        "_R_Ore_T03", "_R_Crystal_T03", "_UC_T02", "_C_T01", "_T05", "_T04",
        "_T03", "_T02", "_T01",
    ] {
        if s.len() > suffix.len() && s[s.len() - suffix.len()..].eq_ignore_ascii_case(suffix) {
            s.truncate(s.len() - suffix.len());
            break;
        }
    }
    s
}

/// Lossless 19-category classifier for `athena` and `common_core` templates.
pub fn classify_locker_template(template_id: &str, gameplay_tags: &[String]) -> LosslessCategory {
    let prefix = template_id
        .split_once(':')
        .map(|(p, _)| p)
        .unwrap_or(template_id)
        .to_ascii_lowercase();
    let has_tag = |needle: &str| gameplay_tags.iter().any(|t| t.to_ascii_lowercase().contains(needle));

    match prefix.as_str() {
        "athenacharacter" => LosslessCategory::Outfits,
        "athenabackpack" | "athenapetcarrier" => LosslessCategory::BackBlings,
        "athenapickaxe" => LosslessCategory::Pickaxes,
        "athenaglider" => LosslessCategory::Gliders,
        "athenaskydivecontrail" => LosslessCategory::Contrails,
        "athenaspray" => LosslessCategory::Sprays,
        "athenaemoji" => LosslessCategory::Emoticons,
        "athenatoy" => LosslessCategory::Toys,
        "athenadance" => {
            if has_tag("emotetype.spray") {
                LosslessCategory::Sprays
            } else if has_tag("emotetype.emoji") {
                LosslessCategory::Emoticons
            } else if has_tag("emotetype.toy") {
                LosslessCategory::Toys
            } else {
                LosslessCategory::Emotes
            }
        }
        "athenaitemwrap" => LosslessCategory::Wraps,
        "athenamusicpack" => LosslessCategory::LobbyMusic,
        "athenaloadingscreen" => LosslessCategory::LoadingScreens,
        "athenashoes" | "cosmeticshoes" => LosslessCategory::Kicks,
        "sparkssong" => LosslessCategory::JamTracks,
        "sparksguitar" | "sparksbass" | "sparksdrums" | "sparksmic" | "sparkskeyboard" => {
            LosslessCategory::Instruments
        }
        p if p.starts_with("vehiclecosmetics_") => LosslessCategory::Vehicles,
        p if p.starts_with("juno_") => LosslessCategory::Lego,
        "homebasebannericon" | "homebasebannercolor" => LosslessCategory::Banners,
        _ => LosslessCategory::OtherLocker,
    }
}

/// Lossless 9-category classifier for `campaign` and `collection_book_*` templates.
pub fn classify_stw_template(template_id: &str, is_manager: bool) -> LosslessCategory {
    let (prefix_raw, bare_raw) = template_id.split_once(':').unwrap_or(("", template_id));
    let prefix = prefix_raw.to_ascii_lowercase();
    let bare = bare_raw.to_ascii_lowercase();

    match prefix.as_str() {
        "hero" => LosslessCategory::StwHeroes,
        "worker" => {
            if is_manager || bare.starts_with("manager") {
                LosslessCategory::StwLeadSurvivors
            } else {
                LosslessCategory::StwSurvivors
            }
        }
        "defender" => LosslessCategory::StwDefenders,
        "schematic" => {
            if bare.contains("_trap_") || bare.starts_with("tid_") {
                LosslessCategory::StwTraps
            } else if bare.contains("sword")
                || bare.contains("axe")
                || bare.contains("scythe")
                || bare.contains("spear")
                || bare.contains("hardware")
            {
                LosslessCategory::StwMelee
            } else {
                LosslessCategory::StwRanged
            }
        }
        "accountresource" | "cardpack" | "ingredient" | "weapon" | "trap" => {
            LosslessCategory::StwResourcesLlamas
        }
        _ => LosslessCategory::OtherStw,
    }
}

/// Verifies lossless accounting: sum of category counts equals total unique items.
pub fn verify_lossless_counts(counts: &HashMap<LosslessCategory, usize>, total_unique: usize) -> bool {
    let sum: usize = counts.values().copied().sum();
    sum == total_unique
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalizes_stw_suffixes_and_classifies_all_groups() {
        assert_eq!(
            normalize_stw_asset_id("Schematic:SID_Assault_Auto_Founders_SR_Ore_T05"),
            "SID_Assault_Auto_Founders"
        );
        assert_eq!(
            classify_locker_template("AthenaDance:SPID_Test", &["Cosmetics.EmoteType.Spray".into()]),
            LosslessCategory::Sprays
        );
        assert_eq!(
            classify_locker_template("UnrecognizedPrefix:MysteryAsset", &[]),
            LosslessCategory::OtherLocker
        );
        assert_eq!(
            classify_stw_template("Worker:managerdoctor_sr_01", true),
            LosslessCategory::StwLeadSurvivors
        );
        assert_eq!(
            classify_stw_template("Schematic:SID_Trap_Wall_Broadside_T05", false),
            LosslessCategory::StwTraps
        );
        assert_eq!(
            classify_stw_template("CustomStw:UnknownItem", false),
            LosslessCategory::OtherStw
        );
    }
}
