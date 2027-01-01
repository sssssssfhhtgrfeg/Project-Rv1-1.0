//! Standalone AK47-style locker PNG renderer DTOs and pure layout/sort rules.
//!
//! This module only knows about native Project R locker metadata. It has no
//! dependency on the Raika or Fortnite.GG connectors.

use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::sync::OnceLock;

fn default_true() -> bool {
    true
}

/// Curated OG / Founder / Tier-100 / event exclusive IDs used by the
/// `Exclusives` render category. Keys are lowercase bare IDs or template IDs.
pub const EXCLUSIVES_CURATED_IDS: &[&str] = &[
    // Founder / Save the World
    "cid_095_athena_commando_m_founder",
    "cid_096_athena_commando_f_founder",
    "bid_032_foundermale",
    "bid_033_founderfemale",
    "founderglider",
    "founderumbrella",
    "glider_founder_umbrella",
    "umbrella_founders",
    "pickaxe_id_153_roseleader",
    "glider_id_161_roseleader",
    "eid_ridethepony_athena",
    "eid_ridetheponytwo",
    "pickaxe_id_stw001_tier_1",
    "pickaxe_id_stw002_tier_3",
    "pickaxe_id_stw003_tier_4",
    "pickaxe_id_stw004_tier_5",
    "pickaxe_id_stw005_tier_6",
    "pickaxe_id_stw006_tier_7",
    // OG Season 1 / 2
    "cid_028_athena_commando_f_renegaderaider",
    "cid_028_athena_commando_f",
    "cid_017_athena_commando_m_aerialassault",
    "cid_017_athena_commando_m",
    "cid_030_athena_commando_m_halloween",
    "cid_029_athena_commando_f_halloween",
    "cid_035_athena_commando_m_medieval",
    "cid_032_athena_commando_m_medieval",
    "cid_033_athena_commando_f_medieval",
    "cid_039_athena_commando_f_disco",
    "cid_017_athena_commando_m",
    "bid_001_bluesquire",
    "bid_002_royaleknight",
    "bid_004_blackknight",
    "pickaxe_id_011_medieval",
    "pickaxe_id_012_district",
    "pickaxe_id_013_teslacoil",
    "pickaxe_lockjaw",
    "glider_warthog",
    "umbrella_snowflake",
    "glider_id_002_medieval",
    "glider_id_003_district",
    "glider_id_004_disco",
    "eid_floss",
    "eid_worm",
    // OG Season 3+ and event rewards
    "cid_082_athena_commando_m_scavenger",
    "cid_084_athena_commando_m_assassin",
    "cid_115_athena_commando_m_carbideblue",
    "cid_116_athena_commando_m_carbideblack",
    "cid_161_athena_commando_m_drift",
    "cid_165_athena_commando_m_darkviking",
    "cid_237_athena_commando_f_cowgirl",
    "cid_230_athena_commando_m_werewolf",
    "cid_286_athena_commando_f_neoncat",
    "cid_288_athena_commando_m_iceking",
    "cid_347_athena_commando_m_pirateprogressive",
    "cid_349_athena_commando_m_banana",
    "cid_408_athena_commando_f_strawberrypilot",
    "cid_407_athena_commando_m_battlesuit",
    "cid_486_athena_commando_f_streetracerdrift",
    "cid_547_athena_commando_f_meteorwoman",
    "cid_175_athena_commando_m_celestial",
    "cid_478_athena_commando_f_worldcup",
    "cid_a_271_athena_commando_m_fncs_purple",
    "cid_085_athena_commando_m_twitch",
    "cid_089_athena_commando_m_retrogrey",
    "cid_114_athena_commando_f_tacticalwoodland",
    "cid_371_athena_commando_m_speedymidnight",
    "cid_516_athena_commando_m_blackwidowrogue",
    "eid_takethel",
    "eid_bestmates",
    "eid_griddles",
    "eid_banana",
    "eid_conga",
    "eid_trophycelebration",
    "pickaxe_id_294_candycane",
    "wrap_102_worldcup2019",
    "musicpack_016_worldcup",
    "lsid_146_worldcup2019",
];

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum LockerRenderCategory {
    All,
    Skins,
    BackBlings,
    Pickaxes,
    Gliders,
    Emotes {
        #[serde(default = "default_true")]
        exclude_sprays_emojis: bool,
    },
    BuiltInEmotes,
    Wraps,
    Contrails,
    Kicks,
    Exclusives,
}

impl Default for LockerRenderCategory {
    fn default() -> Self {
        Self::All
    }
}

impl LockerRenderCategory {
    pub fn from_query(raw: Option<&str>, exclude_sprays_emojis: bool) -> Result<Self, String> {
        let normalized: String = raw
            .unwrap_or("all")
            .trim()
            .to_ascii_lowercase()
            .chars()
            .filter(|c| c.is_ascii_alphanumeric())
            .collect();
        match normalized.as_str() {
            "" | "all" | "everything" => Ok(Self::All),
            "skins" | "outfits" | "characters" => Ok(Self::Skins),
            "backblings" | "backbling" | "backpacks" => Ok(Self::BackBlings),
            "pickaxes" | "pickaxe" | "harvestingtools" => Ok(Self::Pickaxes),
            "gliders" | "glider" => Ok(Self::Gliders),
            "emotes" | "emote" | "dances" => Ok(Self::Emotes {
                exclude_sprays_emojis,
            }),
            "builtinemotes" | "builtin" | "builtin_emotes" => Ok(Self::BuiltInEmotes),
            "wraps" | "wrap" => Ok(Self::Wraps),
            "contrails" | "contrail" | "skydivecontrails" => Ok(Self::Contrails),
            "kicks" | "kick" | "shoes" => Ok(Self::Kicks),
            "exclusives" | "exclusive" | "og" | "exclusiveog" => Ok(Self::Exclusives),
            other => Err(format!("Unsupported locker render category `{other}`.")),
        }
    }

    pub fn key(&self) -> &'static str {
        match self {
            Self::All => "all",
            Self::Skins => "skins",
            Self::BackBlings => "back_blings",
            Self::Pickaxes => "pickaxes",
            Self::Gliders => "gliders",
            Self::Emotes { .. } => "emotes",
            Self::BuiltInEmotes => "builtin_emotes",
            Self::Wraps => "wraps",
            Self::Contrails => "contrails",
            Self::Kicks => "kicks",
            Self::Exclusives => "exclusives",
        }
    }

    pub fn label(&self) -> &'static str {
        match self {
            Self::All => "All Cosmetics",
            Self::Skins => "Skins",
            Self::BackBlings => "Back Blings",
            Self::Pickaxes => "Pickaxes",
            Self::Gliders => "Gliders",
            Self::Emotes { .. } => "Emotes",
            Self::BuiltInEmotes => "Built-in Emotes",
            Self::Wraps => "Wraps",
            Self::Contrails => "Contrails",
            Self::Kicks => "Kicks",
            Self::Exclusives => "Exclusives",
        }
    }

    pub fn matches(&self, item: &LockerRenderItem) -> bool {
        let category = item.category_key.as_str();
        match self {
            Self::All => !item.builtin_emote,
            Self::Skins => category == "AthenaCharacter",
            Self::BackBlings => matches!(category, "AthenaBackpack" | "AthenaPetCarrier"),
            Self::Pickaxes => category == "AthenaPickaxe",
            Self::Gliders => category == "AthenaGlider",
            Self::Emotes {
                exclude_sprays_emojis,
            } => {
                if item.builtin_emote {
                    false
                } else if *exclude_sprays_emojis {
                    category == "AthenaDance"
                        && !item.bare_id.to_ascii_lowercase().starts_with("spray_")
                        && !item.bare_id.to_ascii_lowercase().starts_with("emoji_")
                        && !item.bare_id.to_ascii_lowercase().starts_with("spid_")
                } else {
                    matches!(category, "AthenaDance" | "AthenaSpray" | "AthenaEmoji")
                }
            }
            // Built-in emotes stay hidden; they belong to their owner outfit.
            Self::BuiltInEmotes => false,
            Self::Wraps => category == "AthenaItemWrap",
            Self::Contrails => category == "AthenaSkyDiveContrail",
            Self::Kicks => matches!(category, "AthenaShoe" | "CosmeticShoes"),
            Self::Exclusives => item.exclusive || is_curated_exclusive(&item.bare_id) || is_curated_exclusive(&item.template_id),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum LockerRenderSort {
    RarityDesc,
    SeasonAsc,
    Alphabetical,
}

impl Default for LockerRenderSort {
    fn default() -> Self {
        Self::RarityDesc
    }
}

impl LockerRenderSort {
    pub fn from_query(raw: Option<&str>) -> Result<Self, String> {
        let normalized: String = raw
            .unwrap_or("rarity_desc")
            .trim()
            .to_ascii_lowercase()
            .chars()
            .filter(|c| c.is_ascii_alphanumeric() || *c == '_')
            .collect();
        match normalized.as_str() {
            "" | "rarity" | "rarity_desc" | "raritydesc" => Ok(Self::RarityDesc),
            "season" | "season_asc" | "seasonasc" => Ok(Self::SeasonAsc),
            "alphabetical" | "alpha" | "name" => Ok(Self::Alphabetical),
            other => Err(format!("Unsupported locker render sort `{other}`.")),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LockerRenderQuery {
    #[serde(default)]
    pub category: LockerRenderCategory,
    #[serde(default)]
    pub columns: Option<u32>,
    #[serde(default, alias = "sort")]
    pub sort_by: LockerRenderSort,
    #[serde(default = "default_true")]
    pub show_names: bool,
    #[serde(default = "default_true")]
    pub show_season_badges: bool,
    #[serde(default = "default_true")]
    pub show_variant_counts: bool,
    #[serde(default)]
    pub target_build: Option<String>,
    #[serde(default)]
    pub page: Option<u32>,
}

impl Default for LockerRenderQuery {
    fn default() -> Self {
        Self {
            category: LockerRenderCategory::All,
            columns: None,
            sort_by: LockerRenderSort::RarityDesc,
            show_names: true,
            show_season_badges: true,
            show_variant_counts: true,
            target_build: None,
            page: None,
        }
    }
}

impl LockerRenderQuery {
    /// Resolve the requested column count against automatic grid sizing.
    pub fn resolved_columns(&self, item_count: usize) -> u32 {
        self.columns
            .filter(|c| *c > 0)
            .map(|c| c.clamp(1, 24))
            .unwrap_or_else(|| auto_columns(item_count))
    }
}

/// Automatic grid column count from item count.
pub fn auto_columns(item_count: usize) -> u32 {
    if item_count <= 40 {
        8
    } else if item_count <= 120 {
        10
    } else if item_count <= 300 {
        12
    } else {
        15
    }
}

/// One cosmetic tile in the native locker render pipeline.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LockerRenderItem {
    pub template_id: String,
    pub bare_id: String,
    pub display_name: String,
    pub category_key: String,
    #[serde(default)]
    pub rarity: String,
    #[serde(default)]
    pub series: Option<String>,
    #[serde(default)]
    pub chapter: Option<i32>,
    #[serde(default)]
    pub season: Option<i32>,
    #[serde(default)]
    pub variant_count: u32,
    #[serde(default)]
    pub exclusive: bool,
    #[serde(default)]
    pub builtin_emote: bool,
    #[serde(default)]
    pub icon_url: Option<String>,
}

impl LockerRenderItem {
    pub fn season_label(&self) -> Option<String> {
        if self.chapter == Some(1) && (1..=2).contains(&self.season.unwrap_or(0)) {
            return Some("OG".to_string());
        }
        let chapter = self.chapter.filter(|c| *c > 0)?;
        let season = self.season.filter(|s| *s > 0);
        match season {
            Some(season) => Some(format!("C{chapter}S{season}")),
            None => Some(format!("C{chapter}")),
        }
    }
}

fn exclusive_catalog_ids() -> &'static HashSet<String> {
    static CATALOG_IDS: OnceLock<HashSet<String>> = OnceLock::new();
    CATALOG_IDS.get_or_init(|| {
        let raw = include_str!("../../data/exclusive_catalog.json");
        let parsed: serde_json::Value = serde_json::from_str(raw).unwrap_or_default();
        parsed
            .get("items")
            .and_then(|v| v.as_object())
            .map(|m| m.keys().map(|k| k.to_ascii_lowercase()).collect())
            .unwrap_or_default()
    })
}

pub fn is_curated_exclusive(raw: &str) -> bool {
    let lower = raw.trim().to_ascii_lowercase();
    let bare = lower.split(':').last().unwrap_or(&lower);
    if EXCLUSIVES_CURATED_IDS
        .iter()
        .any(|id| *id == lower || *id == bare)
    {
        return true;
    }
    let catalog = exclusive_catalog_ids();
    catalog.contains(&lower) || catalog.contains(&bare.to_string())
}

pub fn rarity_rank(rarity: &str) -> u8 {
    let lower = rarity.trim().to_ascii_lowercase();
    if lower.contains("exotic") {
        7
    } else if lower.contains("mythic") {
        6
    } else if lower.contains("legendary") {
        5
    } else if lower.contains("epic") {
        4
    } else if lower.contains("rare") {
        3
    } else if lower.contains("uncommon") {
        2
    } else if lower.contains("common") {
        1
    } else {
        0
    }
}

pub fn series_rank(series: Option<&str>) -> u8 {
    let lower = series.unwrap_or("").trim().to_ascii_lowercase();
    if lower.contains("icon") {
        13
    } else if lower.contains("marvel") {
        12
    } else if lower.contains("star wars") || lower.contains("starwars") {
        11
    } else if lower.contains("dc") {
        10
    } else if lower.contains("gaming") {
        9
    } else if lower.contains("dark") {
        8
    } else if lower.contains("shadow") {
        7
    } else if lower.contains("slurp") {
        6
    } else if lower.contains("lava") {
        5
    } else if lower.contains("frozen") {
        4
    } else if lower.contains("desert") {
        3
    } else if lower.contains("coral") {
        2
    } else if lower.contains("platinum") || lower.contains("gold") {
        1
    } else {
        0
    }
}

fn season_key(item: &LockerRenderItem) -> (i32, i32) {
    let chapter = item.chapter.filter(|c| *c > 0).unwrap_or(999);
    let season = item.season.filter(|s| *s > 0).unwrap_or(999);
    (chapter, season)
}

/// Compare two locker items for the requested sort order.
pub fn compare_locker_items(
    a: &LockerRenderItem,
    b: &LockerRenderItem,
    sort_by: LockerRenderSort,
) -> std::cmp::Ordering {
    match sort_by {
        LockerRenderSort::RarityDesc => rarity_rank(&b.rarity)
            .cmp(&rarity_rank(&a.rarity))
            .then_with(|| series_rank(b.series.as_deref()).cmp(&series_rank(a.series.as_deref())))
            .then_with(|| b.exclusive.cmp(&a.exclusive))
            .then_with(|| season_key(a).cmp(&season_key(b)))
            .then_with(|| {
                a.display_name
                    .to_ascii_lowercase()
                    .cmp(&b.display_name.to_ascii_lowercase())
            })
            // Stable tie-break so pages never repeat or skip items.
            .then_with(|| a.template_id.cmp(&b.template_id)),
        LockerRenderSort::SeasonAsc => season_key(a)
            .cmp(&season_key(b))
            .then_with(|| rarity_rank(&b.rarity).cmp(&rarity_rank(&a.rarity)))
            .then_with(|| {
                a.display_name
                    .to_ascii_lowercase()
                    .cmp(&b.display_name.to_ascii_lowercase())
            })
            .then_with(|| a.template_id.cmp(&b.template_id)),
        LockerRenderSort::Alphabetical => a
            .display_name
            .to_ascii_lowercase()
            .cmp(&b.display_name.to_ascii_lowercase())
            .then_with(|| a.template_id.cmp(&b.template_id)),
    }
}

pub fn sort_locker_items(items: &mut [LockerRenderItem], sort_by: LockerRenderSort) {
    items.sort_by(|a, b| compare_locker_items(a, b, sort_by));
}

#[cfg(test)]
mod tests {
    use super::*;

    fn item(name: &str, rarity: &str, series: Option<&str>) -> LockerRenderItem {
        LockerRenderItem {
            template_id: format!("AthenaCharacter:cid_{name}"),
            bare_id: format!("cid_{name}"),
            display_name: name.to_string(),
            category_key: "AthenaCharacter".to_string(),
            rarity: rarity.to_string(),
            series: series.map(str::to_string),
            chapter: Some(1),
            season: Some(2),
            variant_count: 0,
            exclusive: false,
            builtin_emote: false,
            icon_url: None,
        }
    }

    #[test]
    fn rarity_desc_sorts_legendary_before_epic_and_respects_series() {
        let mut items = vec![
            item("Alpha", "EFortRarity::Epic", None),
            item("Zulu", "EFortRarity::Legendary", None),
            item("Marvel Hero", "EFortRarity::Legendary", Some("Marvel")),
            item("Common", "EFortRarity::Common", None),
        ];
        sort_locker_items(&mut items, LockerRenderSort::RarityDesc);
        let names: Vec<_> = items.iter().map(|i| i.display_name.as_str()).collect();
        assert_eq!(names[0], "Marvel Hero");
        assert_eq!(names[1], "Zulu");
        assert_eq!(names[2], "Alpha");
        assert_eq!(names[3], "Common");
    }

    #[test]
    fn tied_items_sort_by_template_id_for_stable_pages() {
        let mut first = item("Same Name", "EFortRarity::Epic", None);
        first.template_id = "AthenaCharacter:cid_b".to_string();
        let mut second = item("Same Name", "EFortRarity::Epic", None);
        second.template_id = "AthenaCharacter:cid_a".to_string();
        for sort_by in [LockerRenderSort::RarityDesc, LockerRenderSort::SeasonAsc] {
            let mut one = vec![first.clone(), second.clone()];
            let mut two = vec![second.clone(), first.clone()];
            sort_locker_items(&mut one, sort_by);
            sort_locker_items(&mut two, sort_by);
            assert_eq!(one[0].template_id, "AthenaCharacter:cid_a");
            assert_eq!(two[0].template_id, "AthenaCharacter:cid_a");
        }
    }

    #[test]
    fn auto_grid_sizes_cover_boundaries() {
        assert_eq!(auto_columns(0), 8);
        assert_eq!(auto_columns(1), 8);
        assert_eq!(auto_columns(40), 8);
        assert_eq!(auto_columns(41), 10);
        assert_eq!(auto_columns(50), 10);
        assert_eq!(auto_columns(120), 10);
        assert_eq!(auto_columns(121), 12);
        assert_eq!(auto_columns(300), 12);
        assert_eq!(auto_columns(301), 15);
        assert_eq!(auto_columns(400), 15);
        assert_eq!(LockerRenderQuery { columns: None, ..Default::default() }.resolved_columns(1), 8);
        assert_eq!(LockerRenderQuery { columns: Some(6), ..Default::default() }.resolved_columns(400), 6);
    }

    #[test]
    fn category_matching_covers_emotes_and_exclusives() {
        let emote = LockerRenderItem {
            template_id: "AthenaDance:eid_takethel".to_string(),
            bare_id: "eid_takethel".to_string(),
            display_name: "Take The L".to_string(),
            category_key: "AthenaDance".to_string(),
            rarity: "EFortRarity::Epic".to_string(),
            series: None,
            chapter: Some(1),
            season: Some(3),
            variant_count: 0,
            exclusive: false,
            builtin_emote: false,
            icon_url: None,
        };
        assert!(LockerRenderCategory::Emotes { exclude_sprays_emojis: true }.matches(&emote));
        assert!(!LockerRenderCategory::BuiltInEmotes.matches(&emote));
        assert!(LockerRenderCategory::Exclusives.matches(&emote));
        let builtin = LockerRenderItem { builtin_emote: true, ..emote.clone() };
        assert!(!LockerRenderCategory::Emotes { exclude_sprays_emojis: false }.matches(&builtin));
        assert!(!LockerRenderCategory::BuiltInEmotes.matches(&builtin));
        assert!(!LockerRenderCategory::All.matches(&builtin));
        let spray = LockerRenderItem {
            template_id: "AthenaSpray:spray_test".to_string(),
            bare_id: "spray_test".to_string(),
            category_key: "AthenaSpray".to_string(),
            ..emote.clone()
        };
        assert!(!LockerRenderCategory::Emotes { exclude_sprays_emojis: true }.matches(&spray));
        assert!(LockerRenderCategory::Emotes { exclude_sprays_emojis: false }.matches(&spray));
        assert_eq!(LockerRenderCategory::from_query(Some("builtin_emotes"), true).unwrap(), LockerRenderCategory::BuiltInEmotes);
    }

    #[test]
    fn season_asc_and_alphabetical_sorting() {
        let mut items = vec![
            LockerRenderItem { display_name: "Zed".into(), chapter: Some(2), season: Some(1), ..item("zed", "EFortRarity::Rare", None) },
            LockerRenderItem { display_name: "Amy".into(), chapter: Some(1), season: Some(9), ..item("amy", "EFortRarity::Rare", None) },
        ];
        sort_locker_items(&mut items, LockerRenderSort::SeasonAsc);
        assert_eq!(items[0].display_name, "Amy");
        sort_locker_items(&mut items, LockerRenderSort::Alphabetical);
        assert_eq!(items[0].display_name, "Amy");
    }
}
