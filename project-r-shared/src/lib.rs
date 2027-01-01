use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::fs;
use std::path::Path;

pub mod creative;
pub use creative::*;

pub mod dataminer;
pub use dataminer::*;

pub mod connectors;
pub use connectors::fngg::*;
pub use connectors::raika::*;

pub mod locker_render;
pub use locker_render::*;

fn read_dotenv_file_value(path: &str, key: &str) -> Option<String> {
    let raw = fs::read_to_string(path).ok()?;
    for line in raw.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.starts_with('#') {
            continue;
        }
        let trimmed = trimmed.strip_prefix("export ").map(str::trim).unwrap_or(trimmed);
        let Some((name, rest)) = trimmed.split_once('=') else {
            continue;
        };
        if name.trim() != key {
            continue;
        }
        let value = rest
            .trim()
            .trim_matches('"')
            .trim_matches('\'')
            .trim();
        if !value.is_empty() {
            return Some(value.to_string());
        }
    }
    None
}

/// Read a key from `.env.local` first (Freebuff project secrets) and `.env` second.
fn read_dotenv_value(key: &str) -> Option<String> {
    read_dotenv_file_value(".env.local", key).or_else(|| read_dotenv_file_value(".env", key))
}

fn default_raika_base_url() -> String {
    "https://api.raika.gg".to_string()
}

fn default_raika_auth_header() -> String {
    "both".to_string()
}

fn default_raika_check_endpoint() -> String {
    "/v1/checks".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProjectRConfig {
    pub project: ProjectSection,
    pub network: NetworkSection,
    pub storage: StorageSection,
    pub launcher: LauncherSection,
    pub economy: EconomySection,
    pub shop_ai: ShopAiSection,
    pub shield: ShieldSection,
    #[serde(default)]
    pub discord: DiscordSection,
    #[serde(default)]
    pub platform: PlatformSection,
    #[serde(default)]
    pub era: EraSection,
    #[serde(default)]
    pub ai: AiSection,
    /// Optional Raika Checker API key. Never expose this to clients.
    #[serde(default)]
    pub raika_api_key: Option<String>,
    #[serde(default = "default_raika_base_url")]
    pub raika_base_url: String,
    /// Header mode for Raika API calls: `both` (default), `bearer`, or `x-api-key`.
    #[serde(default = "default_raika_auth_header")]
    pub raika_auth_header: String,
    /// Check creation endpoint path, adjustable without recompiling.
    #[serde(default = "default_raika_check_endpoint")]
    pub raika_check_endpoint: String,
}

pub const DEV_ROLE_LABEL: &str = "[EPIC] Dev";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CatalogFilterMode {
    CleanAll,
    EverythingRaw,
    Progression,
}

impl Default for CatalogFilterMode {
    fn default() -> Self {
        Self::CleanAll
    }
}

impl CatalogFilterMode {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::CleanAll => "clean_all",
            Self::EverythingRaw => "everything_raw",
            Self::Progression => "progression",
        }
    }

    pub fn parse(raw: &str) -> Option<Self> {
        match raw.trim().to_ascii_lowercase().as_str() {
            "clean_all" | "cleanall" | "clean" => Some(Self::CleanAll),
            "everything_raw" | "everythingraw" | "raw" | "everything" => Some(Self::EverythingRaw),
            "progression" => Some(Self::Progression),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EraCapability {
    pub era_id: &'static str,
    pub label: &'static str,
    pub ue_generation: UeGeneration,
    pub supports_locker_v4: bool,
    pub supports_back_bling: bool,
    pub supports_contrails: bool,
    pub supports_wraps: bool,
    pub supports_music_packs: bool,
    pub supports_loading_screens: bool,
    pub supports_variants: bool,
    pub supports_zero_build: bool,
    pub supports_vehicles: bool,
    pub supports_festival_jam: bool,
    pub supports_demo_net_driver: bool,
    pub creative_v1: bool,
    pub creative_event_mode: CreativeEventMode,
}

pub fn resolve_era_capability(version: &str) -> EraCapability {
    let (major, _) = parse_major_minor(version);
    let creative_event_mode = creative_event_mode_for_version(version);
    let creative_v1 = supports_creative_v1(version);
    if is_ot_build_version(version) || major == 0 {
        return EraCapability {
            era_id: "ot_alpha",
            label: "Online Test / Alpha (OT1–OT11)",
            ue_generation: UeGeneration::Ue4Legacy,
            supports_locker_v4: false,
            supports_back_bling: false,
            supports_contrails: false,
            supports_wraps: false,
            supports_music_packs: false,
            supports_loading_screens: false,
            supports_variants: false,
            supports_zero_build: false,
            supports_vehicles: false,
            supports_festival_jam: false,
            supports_demo_net_driver: false,
            creative_v1: false,
            creative_event_mode: CreativeEventMode::None,
        };
    }
    match major {
        1..=2 => EraCapability {
            era_id: "ch1_early",
            label: "Chapter 1 Early (v1.0–v2.5)",
            ue_generation: UeGeneration::Ue4Legacy,
            supports_locker_v4: false,
            supports_back_bling: false,
            supports_contrails: false,
            supports_wraps: false,
            supports_music_packs: false,
            supports_loading_screens: false,
            supports_variants: false,
            supports_zero_build: false,
            supports_vehicles: false,
            supports_festival_jam: false,
            supports_demo_net_driver: false,
            creative_v1,
            creative_event_mode,
        },
        3..=6 => EraCapability {
            era_id: "ch1_mid",
            label: "Chapter 1 Mid (v3.0–v6.31)",
            ue_generation: UeGeneration::Ue4Legacy,
            supports_locker_v4: false,
            supports_back_bling: true,
            supports_contrails: true,
            supports_wraps: false,
            supports_music_packs: major >= 6,
            supports_loading_screens: true,
            supports_variants: major >= 4,
            supports_zero_build: false,
            supports_vehicles: false,
            supports_festival_jam: false,
            supports_demo_net_driver: true,
            creative_v1,
            creative_event_mode,
        },
        7..=10 => EraCapability {
            era_id: "ch1_late",
            label: "Chapter 1 Late (v7.0–v10.40)",
            ue_generation: UeGeneration::Ue4Legacy,
            supports_locker_v4: false,
            supports_back_bling: true,
            supports_contrails: true,
            supports_wraps: true,
            supports_music_packs: true,
            supports_loading_screens: true,
            supports_variants: true,
            supports_zero_build: false,
            supports_vehicles: false,
            supports_festival_jam: false,
            supports_demo_net_driver: true,
            creative_v1,
            creative_event_mode,
        },
        11..=18 => EraCapability {
            era_id: "ch2",
            label: "Chapter 2 (v11.0–v18.40)",
            ue_generation: detect_ue_generation(version),
            supports_locker_v4: false,
            supports_back_bling: true,
            supports_contrails: true,
            supports_wraps: true,
            supports_music_packs: true,
            supports_loading_screens: true,
            supports_variants: true,
            supports_zero_build: false,
            supports_vehicles: major >= 13,
            supports_festival_jam: false,
            supports_demo_net_driver: true,
            creative_v1,
            creative_event_mode,
        },
        19..=27 => EraCapability {
            era_id: "ch3_ch4",
            label: "Chapter 3–4 (v19.0–v27.11)",
            ue_generation: UeGeneration::Ue5Early,
            supports_locker_v4: false,
            supports_back_bling: true,
            supports_contrails: true,
            supports_wraps: true,
            supports_music_packs: true,
            supports_loading_screens: true,
            supports_variants: true,
            supports_zero_build: major >= 20,
            supports_vehicles: true,
            supports_festival_jam: false,
            supports_demo_net_driver: true,
            creative_v1,
            creative_event_mode,
        },
        28..=32 => EraCapability {
            era_id: "ch5",
            label: "Chapter 5 & Remix (v28.0–v32.x)",
            ue_generation: UeGeneration::Ue5Four,
            supports_locker_v4: true,
            supports_back_bling: true,
            supports_contrails: true,
            supports_wraps: true,
            supports_music_packs: true,
            supports_loading_screens: true,
            supports_variants: true,
            supports_zero_build: true,
            supports_vehicles: true,
            supports_festival_jam: true,
            supports_demo_net_driver: true,
            creative_v1,
            creative_event_mode,
        },
        _ => EraCapability {
            era_id: "ch6_plus",
            label: "Chapter 6+ Current (v33.0–v44.10+)",
            ue_generation: UeGeneration::Ue5Current,
            supports_locker_v4: true,
            supports_back_bling: true,
            supports_contrails: true,
            supports_wraps: true,
            supports_music_packs: true,
            supports_loading_screens: true,
            supports_variants: true,
            supports_zero_build: true,
            supports_vehicles: true,
            supports_festival_jam: true,
            supports_demo_net_driver: true,
            creative_v1,
            creative_event_mode,
        },
    }
}

pub fn is_dev_privileged(_account_id: &str, discord_id: Option<&str>) -> bool {
    let Some(did) = discord_id.map(str::trim).filter(|s| !s.is_empty()) else {
        return false;
    };
    if let Ok(owner) = std::env::var("DISCORD_OWNER_ID") {
        if !owner.trim().is_empty() && owner.trim() == did {
            return true;
        }
    }
    if let Ok(devs) = std::env::var("PROJECTR_DEV_DISCORD_IDS") {
        if devs.split(',').any(|entry| entry.trim() == did) {
            return true;
        }
    }
    false
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProjectSection {
    pub name: String,
    pub edition: String,
    pub build_version: String,
    #[serde(default = "default_supported_range")]
    pub supported_version_range: String,
    #[serde(default = "default_true")]
    pub auto_detect_client_version: bool,
    pub engine_version: String,
    pub mode: String,
    pub progression_mode: ProgressionMode,
}

fn default_supported_range() -> String {
    "OT1 - 44.10".to_string()
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum UeGeneration {
    Ue4Legacy,     // OT1 - OT11, Alpha 0.x, v1.0 - v11.x (UE 4.10 - 4.24)
    Ue4Late,       // v12.0 - v18.40 (UE 4.25 - 4.27)
    Ue5Early,      // v19.0 - v27.11 (UE 5.0 - 5.3)
    Ue5Four,       // v28.0 - v32.x (UE 5.4)
    Ue5Current,    // v33.0 - v44.x+ (UE 5.5 - 5.6, Ch6 - Current Season)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SeasonPreset {
    pub version: String,
    pub season_num: u32,
    pub label: String,
    pub engine_label: String,
    pub ue_generation: UeGeneration,
    pub uses_locker_v4: bool,
    pub uses_iostore: bool,
    pub default_playlist: String,
}

pub fn is_ot_build_version(version: &str) -> bool {
    let cleaned = version.trim().to_ascii_uppercase();
    if let Some(rest) = cleaned.strip_prefix("OT") {
        let trimmed = rest.trim_start_matches(['-', '_', ' ']);
        let mut parts = trimmed.split('.');
        let major_ok = parts
            .next()
            .and_then(|p| p.parse::<u32>().ok())
            .map(|n| (1..=15).contains(&n))
            .unwrap_or(false);
        let minor_ok = match parts.next() {
            None => true,
            Some(m) => m.parse::<u32>().ok().map(|n| n <= 99).unwrap_or(false),
        };
        return major_ok && minor_ok && parts.next().is_none();
    }
    false
}

pub fn parse_major_minor(version: &str) -> (u32, u32) {
    let raw = version.trim();
    if is_ot_build_version(raw) {
        let upper = raw.to_ascii_uppercase();
        let rest = upper.trim_start_matches("OT").trim_start_matches(['-', '_', ' ']);
        let mut parts = rest.split('.');
        let ot_num = parts.next().and_then(|p| p.parse::<u32>().ok()).unwrap_or(1);
        return (0, ot_num);
    }
    let cleaned = raw.trim_start_matches('v').trim_start_matches('V');
    let mut parts = cleaned.split('.');
    let major = parts.next().and_then(|p| p.parse::<u32>().ok()).unwrap_or(44);
    let minor = parts.next().and_then(|p| p.parse::<u32>().ok()).unwrap_or(10);
    (major, minor)
}

pub fn is_supported_build_version(version: &str) -> bool {
    let raw = version.trim();
    if raw.is_empty() {
        return false;
    }
    if is_ot_build_version(raw) {
        return true;
    }
    let cleaned = raw.trim_start_matches('v').trim_start_matches('V');
    let mut parts = cleaned.split('.');
    let Some(major_str) = parts.next() else {
        return false;
    };
    let Ok(major) = major_str.parse::<u32>() else {
        return false;
    };
    let minor = match parts.next() {
        Some(m) => match m.parse::<u32>() {
            Ok(val) => val,
            Err(_) => return false,
        },
        None => 0,
    };
    major <= 44 && minor <= 99
}

pub fn detect_ue_generation(version: &str) -> UeGeneration {
    let (major, _) = parse_major_minor(version);
    match major {
        0..=11 => UeGeneration::Ue4Legacy,
        12..=18 => UeGeneration::Ue4Late,
        19..=27 => UeGeneration::Ue5Early,
        28..=32 => UeGeneration::Ue5Four,
        _ => UeGeneration::Ue5Current,
    }
}

pub fn season_num_from_version(version: &str) -> u32 {
    let (major, _) = parse_major_minor(version);
    major.clamp(0, 44)
}

pub fn saved_dir_suffix_for_version(version: &str) -> String {
    if is_ot_build_version(version) {
        let safe = version.trim().to_ascii_uppercase().replace('.', "_").replace(' ', "");
        return format!("Saved_ProjectR_{safe}");
    }
    let (major, minor) = parse_major_minor(version);
    if major == 31 {
        "Saved_ProjectR_v31".to_string()
    } else {
        format!("Saved_ProjectR_v{major}_{minor:02}")
    }
}

pub fn supported_season_presets() -> Vec<SeasonPreset> {
    vec![
        SeasonPreset {
            version: "44.10".to_string(),
            season_num: 44,
            label: "Current Season — Fortnite Infinite S1 (v44.10)".to_string(),
            engine_label: "UE 5.6".to_string(),
            ue_generation: UeGeneration::Ue5Current,
            uses_locker_v4: true,
            uses_iostore: true,
            default_playlist: "Playlist_DefaultSolo".to_string(),
        },
        SeasonPreset {
            version: "44.00".to_string(),
            season_num: 44,
            label: "Chapter 8 / Fortnite Infinite Launch (v44.00)".to_string(),
            engine_label: "UE 5.6".to_string(),
            ue_generation: UeGeneration::Ue5Current,
            uses_locker_v4: true,
            uses_iostore: true,
            default_playlist: "Playlist_DefaultSolo".to_string(),
        },
        SeasonPreset {
            version: "40.00".to_string(),
            season_num: 40,
            label: "Chapter 7 Season 1 (v40.00)".to_string(),
            engine_label: "UE 5.6".to_string(),
            ue_generation: UeGeneration::Ue5Current,
            uses_locker_v4: true,
            uses_iostore: true,
            default_playlist: "Playlist_DefaultSolo".to_string(),
        },
        SeasonPreset {
            version: "35.00".to_string(),
            season_num: 35,
            label: "Chapter 6 Season 2 (v35.00)".to_string(),
            engine_label: "UE 5.5".to_string(),
            ue_generation: UeGeneration::Ue5Current,
            uses_locker_v4: true,
            uses_iostore: true,
            default_playlist: "Playlist_DefaultSolo".to_string(),
        },
        SeasonPreset {
            version: "33.00".to_string(),
            season_num: 33,
            label: "Chapter 6 Season 1 (v33.00)".to_string(),
            engine_label: "UE 5.5".to_string(),
            ue_generation: UeGeneration::Ue5Current,
            uses_locker_v4: true,
            uses_iostore: true,
            default_playlist: "Playlist_DefaultSolo".to_string(),
        },
        SeasonPreset {
            version: "32.00".to_string(),
            season_num: 32,
            label: "Chapter 2 Remix (v32.00)".to_string(),
            engine_label: "UE 5.4".to_string(),
            ue_generation: UeGeneration::Ue5Four,
            uses_locker_v4: true,
            uses_iostore: true,
            default_playlist: "Playlist_DefaultSolo".to_string(),
        },
        SeasonPreset {
            version: "31.40".to_string(),
            season_num: 31,
            label: "Chapter 5 Season 4 (v31.40)".to_string(),
            engine_label: "UE 5.4".to_string(),
            ue_generation: UeGeneration::Ue5Four,
            uses_locker_v4: true,
            uses_iostore: true,
            default_playlist: "Playlist_DefaultSolo".to_string(),
        },
        SeasonPreset {
            version: "29.40".to_string(),
            season_num: 29,
            label: "Chapter 5 Season 2 (v29.40)".to_string(),
            engine_label: "UE 5.4".to_string(),
            ue_generation: UeGeneration::Ue5Four,
            uses_locker_v4: true,
            uses_iostore: true,
            default_playlist: "Playlist_DefaultSolo".to_string(),
        },
        SeasonPreset {
            version: "27.00".to_string(),
            season_num: 27,
            label: "Chapter 4 Season OG (v27.00)".to_string(),
            engine_label: "UE 5.3".to_string(),
            ue_generation: UeGeneration::Ue5Early,
            uses_locker_v4: false,
            uses_iostore: true,
            default_playlist: "Playlist_DefaultSolo".to_string(),
        },
        SeasonPreset {
            version: "24.40".to_string(),
            season_num: 24,
            label: "Chapter 4 Season 2 (v24.40)".to_string(),
            engine_label: "UE 5.1".to_string(),
            ue_generation: UeGeneration::Ue5Early,
            uses_locker_v4: false,
            uses_iostore: true,
            default_playlist: "Playlist_DefaultSolo".to_string(),
        },
        SeasonPreset {
            version: "20.40".to_string(),
            season_num: 20,
            label: "Chapter 3 Season 2 (v20.40)".to_string(),
            engine_label: "UE 5.0".to_string(),
            ue_generation: UeGeneration::Ue5Early,
            uses_locker_v4: false,
            uses_iostore: true,
            default_playlist: "Playlist_DefaultSolo".to_string(),
        },
        SeasonPreset {
            version: "17.50".to_string(),
            season_num: 17,
            label: "Chapter 2 Season 7 (v17.50)".to_string(),
            engine_label: "UE 4.27".to_string(),
            ue_generation: UeGeneration::Ue4Late,
            uses_locker_v4: false,
            uses_iostore: true,
            default_playlist: "Playlist_DefaultSolo".to_string(),
        },
        SeasonPreset {
            version: "14.60".to_string(),
            season_num: 14,
            label: "Chapter 2 Season 4 (v14.60)".to_string(),
            engine_label: "UE 4.26".to_string(),
            ue_generation: UeGeneration::Ue4Late,
            uses_locker_v4: false,
            uses_iostore: true,
            default_playlist: "Playlist_DefaultSolo".to_string(),
        },
        SeasonPreset {
            version: "13.40".to_string(),
            season_num: 13,
            label: "Chapter 2 Season 3 (v13.40)".to_string(),
            engine_label: "UE 4.25".to_string(),
            ue_generation: UeGeneration::Ue4Late,
            uses_locker_v4: false,
            uses_iostore: false,
            default_playlist: "Playlist_DefaultSolo".to_string(),
        },
        SeasonPreset {
            version: "12.61".to_string(),
            season_num: 12,
            label: "Chapter 2 Season 2 (v12.61)".to_string(),
            engine_label: "UE 4.25".to_string(),
            ue_generation: UeGeneration::Ue4Late,
            uses_locker_v4: false,
            uses_iostore: false,
            default_playlist: "Playlist_DefaultSolo".to_string(),
        },
        SeasonPreset {
            version: "10.40".to_string(),
            season_num: 10,
            label: "Chapter 1 Season X (v10.40)".to_string(),
            engine_label: "UE 4.23".to_string(),
            ue_generation: UeGeneration::Ue4Legacy,
            uses_locker_v4: false,
            uses_iostore: false,
            default_playlist: "Playlist_DefaultSolo".to_string(),
        },
        SeasonPreset {
            version: "8.51".to_string(),
            season_num: 8,
            label: "Chapter 1 Season 8 (v8.51)".to_string(),
            engine_label: "UE 4.22".to_string(),
            ue_generation: UeGeneration::Ue4Legacy,
            uses_locker_v4: false,
            uses_iostore: false,
            default_playlist: "Playlist_DefaultSolo".to_string(),
        },
        SeasonPreset {
            version: "7.40".to_string(),
            season_num: 7,
            label: "Chapter 1 Season 7 (v7.40)".to_string(),
            engine_label: "UE 4.21".to_string(),
            ue_generation: UeGeneration::Ue4Legacy,
            uses_locker_v4: false,
            uses_iostore: false,
            default_playlist: "Playlist_DefaultSolo".to_string(),
        },
        SeasonPreset {
            version: "5.41".to_string(),
            season_num: 5,
            label: "Chapter 1 Season 5 (v5.41)".to_string(),
            engine_label: "UE 4.20".to_string(),
            ue_generation: UeGeneration::Ue4Legacy,
            uses_locker_v4: false,
            uses_iostore: false,
            default_playlist: "Playlist_DefaultSolo".to_string(),
        },
        SeasonPreset {
            version: "3.50".to_string(),
            season_num: 3,
            label: "Chapter 1 Season 3 (v3.50)".to_string(),
            engine_label: "UE 4.19".to_string(),
            ue_generation: UeGeneration::Ue4Legacy,
            uses_locker_v4: false,
            uses_iostore: false,
            default_playlist: "Playlist_DefaultSolo".to_string(),
        },
        SeasonPreset {
            version: "1.8.0".to_string(),
            season_num: 1,
            label: "Chapter 1 Season 1 (v1.8.0)".to_string(),
            engine_label: "UE 4.16".to_string(),
            ue_generation: UeGeneration::Ue4Legacy,
            uses_locker_v4: false,
            uses_iostore: false,
            default_playlist: "Playlist_DefaultSolo".to_string(),
        },
        SeasonPreset {
            version: "OT11".to_string(),
            season_num: 0,
            label: "Online Test 11 (OT11 — Pre-Release Alpha)".to_string(),
            engine_label: "UE 4.14".to_string(),
            ue_generation: UeGeneration::Ue4Legacy,
            uses_locker_v4: false,
            uses_iostore: false,
            default_playlist: "Playlist_Campaign_TwinePeaks".to_string(),
        },
        SeasonPreset {
            version: "OT10".to_string(),
            season_num: 0,
            label: "Online Test 10 (OT10 — Alpha)".to_string(),
            engine_label: "UE 4.12".to_string(),
            ue_generation: UeGeneration::Ue4Legacy,
            uses_locker_v4: false,
            uses_iostore: false,
            default_playlist: "Playlist_Campaign_TwinePeaks".to_string(),
        },
        SeasonPreset {
            version: "OT6.5".to_string(),
            season_num: 0,
            label: "Online Test 6.5 (OT6.5 — Classic Alpha)".to_string(),
            engine_label: "UE 4.11".to_string(),
            ue_generation: UeGeneration::Ue4Legacy,
            uses_locker_v4: false,
            uses_iostore: false,
            default_playlist: "Playlist_Campaign_TwinePeaks".to_string(),
        },
        SeasonPreset {
            version: "OT1".to_string(),
            season_num: 0,
            label: "Online Test 1 (OT1 — Earliest Alpha)".to_string(),
            engine_label: "UE 4.10".to_string(),
            ue_generation: UeGeneration::Ue4Legacy,
            uses_locker_v4: false,
            uses_iostore: false,
            default_playlist: "Playlist_Campaign_TwinePeaks".to_string(),
        },
    ]
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ProgressionMode {
    UnlockAll,
    Progression,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NetworkSection {
    pub bind_address: String,
    pub http_eos_port: u16,
    pub xmpp_ws_port: u16,
    pub admin_api_port: u16,
    pub gameserver_udp_port: u16,
    pub net_tick_rate: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StorageSection {
    pub database_dir: String,
    pub database_file: String,
    pub pak_data_dir: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LauncherSection {
    pub game_executable: String,
    pub hook_dll: String,
    pub gameserver_dll: String,
    pub discord_bridge: String,
    pub backend_executable: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EconomySection {
    pub starting_vbucks: i64,
    pub starting_return_tickets: u32,
    pub reward_per_elim: i64,
    pub reward_per_win: i64,
    pub reward_per_stw_mission: i64,
    pub reward_per_creative_15m: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ShopAiSection {
    pub rotation_hours: u64,
    pub daily_slots: usize,
    pub featured_slots: usize,
    pub curated_bundle_slots: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ShieldSection {
    pub enabled: bool,
    pub enforce_loopback_only: bool,
    pub verify_dll_signatures: bool,
    pub telemetry_interval_secs: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DiscordSection {
    pub enabled: bool,
    pub client_id: String,
    #[serde(default)]
    pub guild_id: String,
    #[serde(default = "default_bot_token_env")]
    pub bot_token_env: String,
    #[serde(default = "default_owner_id_env")]
    pub owner_id_env: String,
    #[serde(default = "default_dev_role_label")]
    pub dev_role_label: String,
    pub ipc_port: u16,
    pub presence_update_secs: u64,
}

fn default_bot_token_env() -> String {
    "DISCORD_BOT_TOKEN".to_string()
}

fn default_owner_id_env() -> String {
    "DISCORD_OWNER_ID".to_string()
}

fn default_dev_role_label() -> String {
    DEV_ROLE_LABEL.to_string()
}

impl Default for DiscordSection {
    fn default() -> Self {
        Self {
            enabled: true,
            client_id: "1290000000000000000".to_string(),
            guild_id: String::new(),
            bot_token_env: default_bot_token_env(),
            owner_id_env: default_owner_id_env(),
            dev_role_label: default_dev_role_label(),
            ipc_port: 3554,
            presence_update_secs: 15,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EraSection {
    #[serde(default = "default_eras_config_file")]
    pub config_file: String,
    #[serde(default)]
    pub filter_mode: CatalogFilterMode,
    #[serde(default = "default_late_game_bots")]
    pub late_game_bots: u32,
    #[serde(default)]
    pub bubble_builds: bool,
}

fn default_eras_config_file() -> String {
    "eras.toml".to_string()
}

fn default_late_game_bots() -> u32 {
    99
}

impl Default for EraSection {
    fn default() -> Self {
        Self {
            config_file: default_eras_config_file(),
            filter_mode: CatalogFilterMode::CleanAll,
            late_game_bots: default_late_game_bots(),
            bubble_builds: false,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AiSection {
    #[serde(default = "default_ai_provider")]
    pub provider: String,
    #[serde(default = "default_gemini_key_env")]
    pub api_key_env: String,
    #[serde(default = "default_gemini_audit_model")]
    pub audit_model: String,
    #[serde(default = "default_gemini_thinking_level")]
    pub thinking_level: String,
    #[serde(default = "default_gemini_fast_model")]
    pub fast_model: String,
    #[serde(default = "default_gemini_fallback_model")]
    pub fallback_model: String,
}

fn default_ai_provider() -> String {
    "google_ai_studio".to_string()
}

fn default_gemini_key_env() -> String {
    "GEMINI_API_KEY".to_string()
}

fn default_gemini_audit_model() -> String {
    "gemini-helium".to_string()
}

fn default_gemini_thinking_level() -> String {
    "xhigh".to_string()
}

fn default_gemini_fast_model() -> String {
    "gemini-3-flash-preview".to_string()
}

fn default_gemini_fallback_model() -> String {
    "gemini-3-pro-preview".to_string()
}

impl Default for AiSection {
    fn default() -> Self {
        Self {
            provider: default_ai_provider(),
            api_key_env: default_gemini_key_env(),
            audit_model: default_gemini_audit_model(),
            thinking_level: default_gemini_thinking_level(),
            fast_model: default_gemini_fast_model(),
            fallback_model: default_gemini_fallback_model(),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TargetDevicePlatform {
    WindowsDesktop,
    GamingLaptop,
    HandheldWindows,
    LinuxDesktop,
    HandheldLinux,
    Chromebook,
    MacAppleSilicon,
    XboxDevMode,
    Ps5Jailbroken,
}

impl Default for TargetDevicePlatform {
    fn default() -> Self {
        Self::WindowsDesktop
    }
}

impl TargetDevicePlatform {
    pub fn all() -> &'static [Self] {
        &[
            Self::WindowsDesktop,
            Self::GamingLaptop,
            Self::HandheldWindows,
            Self::LinuxDesktop,
            Self::HandheldLinux,
            Self::Chromebook,
            Self::MacAppleSilicon,
            Self::XboxDevMode,
            Self::Ps5Jailbroken,
        ]
    }

    pub fn id(self) -> &'static str {
        match self {
            Self::WindowsDesktop => "windows_desktop",
            Self::GamingLaptop => "gaming_laptop",
            Self::HandheldWindows => "handheld_windows",
            Self::LinuxDesktop => "linux_desktop",
            Self::HandheldLinux => "handheld_linux",
            Self::Chromebook => "chromebook",
            Self::MacAppleSilicon => "mac_apple",
            Self::XboxDevMode => "xbox_dev_mode",
            Self::Ps5Jailbroken => "ps5_jailbroken",
        }
    }

    pub fn parse(raw: &str) -> Option<Self> {
        match raw.trim().to_ascii_lowercase().as_str() {
            "windows" | "windows_desktop" | "pc" => Some(Self::WindowsDesktop),
            "laptop" | "gaming_laptop" | "gaming-laptop" => Some(Self::GamingLaptop),
            "handheld" | "handheld_windows" | "rog_ally" | "legion_go" | "msi_claw" => {
                Some(Self::HandheldWindows)
            }
            "linux" | "linux_desktop" | "ubuntu" | "fedora" | "arch" | "proton" => {
                Some(Self::LinuxDesktop)
            }
            "steamos" | "steamdeck" | "steam_deck" | "handheld_linux" => {
                Some(Self::HandheldLinux)
            }
            "chromebook" | "chromeos" | "crostini" => Some(Self::Chromebook),
            "mac" | "macos" | "mac_apple" | "apple_silicon" | "m1" | "m2" | "m3" | "m4"
            | "m5" | "m6" => Some(Self::MacAppleSilicon),
            "xbox" | "xbox_dev" | "xbox_dev_mode" => Some(Self::XboxDevMode),
            "ps5" | "ps5_jailbroken" | "ps5_etahen" => Some(Self::Ps5Jailbroken),
            _ => None,
        }
    }

    pub fn label(self) -> &'static str {
        match self {
            Self::WindowsDesktop => "Windows Desktop (x64)",
            Self::GamingLaptop => "Gaming Laptop (144Hz–240Hz DX12)",
            Self::HandheldWindows => "Windows Handheld (ROG Ally / Legion Go / Claw)",
            Self::LinuxDesktop => "Linux Desktop (Ubuntu / Fedora / Arch / Proton)",
            Self::HandheldLinux => "Steam Deck / Linux Handheld (SteamOS / Proton)",
            Self::Chromebook => "Chromebook (ChromeOS Linux / Crostini / Android)",
            Self::MacAppleSilicon => "Mac (Apple M1–M6+ & Intel macOS)",
            Self::XboxDevMode => "Xbox Dev Mode (Series X|S / One UWP)",
            Self::Ps5Jailbroken => "Jailbroken PS5 (etaHEN / kstuff + Itemzflow)",
        }
    }

    pub fn requires_lan_bridge(self) -> bool {
        matches!(self, Self::XboxDevMode | Self::Ps5Jailbroken)
    }

    pub fn delivery_method(self) -> &'static str {
        match self {
            Self::WindowsDesktop | Self::GamingLaptop | Self::HandheldWindows => {
                "Local Win64 client + ProjectR_Hook.dll + ProjectR_GS.dll"
            }
            Self::LinuxDesktop => {
                "Native Linux x64 Backend/Launcher/Bot + Proton/Wine/Lutris Win64 client (127.0.0.1 loopback)"
            }
            Self::HandheldLinux => {
                "Native Linux Backend/Bot + Proton/Wine Win64 client (127.0.0.1 loopback)"
            }
            Self::Chromebook => {
                "Native Linux Backend inside ChromeOS Crostini + Wine/Proton/Android APK (127.0.0.1 loopback)"
            }
            Self::MacAppleSilicon => {
                "Native macOS Universal Backend/Launcher (Apple M1–M6+ / Intel) + Metal / CrossOver / Whisky / GPTK"
            }
            Self::XboxDevMode => {
                "Xbox Device Portal (https://<xbox-ip>:11443) UWP/GDK sideload -> Host LAN Bridge"
            }
            Self::Ps5Jailbroken => {
                "Unpacked loose folder via Itemzflow + etaHEN/kstuff (no .pkg needed — avoids CE-100028-1) -> Host LAN Bridge"
            }
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PlatformSection {
    #[serde(default)]
    pub target_device: TargetDevicePlatform,
    #[serde(default)]
    pub lan_bridge_enabled: bool,
    #[serde(default = "default_lan_host_ip")]
    pub lan_host_ip: String,
    #[serde(default = "default_display_preset")]
    pub display_preset: String,
}

fn default_lan_host_ip() -> String {
    "127.0.0.1".to_string()
}

fn default_display_preset() -> String {
    "auto".to_string()
}

impl Default for PlatformSection {
    fn default() -> Self {
        Self {
            target_device: TargetDevicePlatform::WindowsDesktop,
            lan_bridge_enabled: false,
            lan_host_ip: default_lan_host_ip(),
            display_preset: default_display_preset(),
        }
    }
}

pub fn is_private_lan_ipv4(ip: &str) -> bool {
    let trimmed = ip.trim();
    if let Ok(addr) = trimmed.parse::<std::net::Ipv4Addr>() {
        addr.is_loopback() || addr.is_private()
    } else {
        false
    }
}

pub fn generate_device_engine_ini(host_ip: &str, http_port: u16, xmpp_port: u16) -> String {
    let host = if is_private_lan_ipv4(host_ip) {
        host_ip.trim()
    } else {
        "127.0.0.1"
    };
    format!(
        "[OnlineSubsystemMcp]\nMcpUrl=\"http://{host}:{http_port}\"\nXmppServerUrl=\"ws://{host}:{xmpp_port}\"\n\n[OnlineSubsystemMcp.OnlineIdentityMcp]\nDomain=\"projectr.local\"\n\n[/Script/Engine.NetworkSettings]\nn.VerifyPeer=False\n"
    )
}

pub fn generate_ps5_itemzflow_param_json(build_version: &str) -> String {
    format!(
        "{{\n  \"applicationCategoryType\": 0,\n  \"contentId\": \"UP1477-PPSA01922_00-PROJECTROFFLINE0\",\n  \"localizedParameters\": {{\n    \"defaultLanguage\": \"en-US\",\n    \"en-US\": {{\n      \"titleName\": \"Project R Offline (v{build_version})\"\n    }}\n  }},\n  \"titleId\": \"PPSA01922\",\n  \"contentVersion\": \"01.000.000\"\n}}\n"
    )
}

pub fn generate_device_game_user_settings_ini(
    device: TargetDevicePlatform,
    ue_gen: UeGeneration,
) -> &'static str {
    match device {
        TargetDevicePlatform::HandheldWindows | TargetDevicePlatform::HandheldLinux => {
            "\
[/Script/FortniteGame.FortGameUserSettings]
PreferredRHI=DX11
bPreferD3D12InGame=False
bPreferFeatureLevelES31=True
bUseNanite=False
bUseDynamicResolution=False
bUseVSync=False
FullscreenMode=1
ResolutionSizeX=1280
ResolutionSizeY=720
FrameRateLimit=60.000000
"
        }
        TargetDevicePlatform::LinuxDesktop | TargetDevicePlatform::Chromebook => {
            "\
[/Script/FortniteGame.FortGameUserSettings]
PreferredRHI=DX11
bPreferD3D12InGame=False
bUseDynamicResolution=False
bUseVSync=False
FullscreenMode=1
ResolutionSizeX=1920
ResolutionSizeY=1080
FrameRateLimit=144.000000
"
        }
        TargetDevicePlatform::GamingLaptop => {
            "\
[/Script/FortniteGame.FortGameUserSettings]
PreferredRHI=DX12
bPreferD3D12InGame=True
bUseDynamicResolution=False
bUseVSync=False
FullscreenMode=1
ResolutionSizeX=1920
ResolutionSizeY=1080
FrameRateLimit=144.000000
"
        }
        TargetDevicePlatform::MacAppleSilicon => {
            "\
[/Script/FortniteGame.FortGameUserSettings]
PreferredRHI=DX11
bPreferD3D12InGame=False
bUseDynamicResolution=False
bUseVSync=False
FullscreenMode=1
ResolutionSizeX=2560
ResolutionSizeY=1600
FrameRateLimit=120.000000
"
        }
        TargetDevicePlatform::XboxDevMode | TargetDevicePlatform::Ps5Jailbroken => {
            "\
[/Script/FortniteGame.FortGameUserSettings]
bUseDynamicResolution=False
bUseVSync=True
ResolutionSizeX=1920
ResolutionSizeY=1080
FrameRateLimit=120.000000
"
        }
        TargetDevicePlatform::WindowsDesktop => match ue_gen {
            UeGeneration::Ue5Early | UeGeneration::Ue5Four | UeGeneration::Ue5Current => {
                "\
[/Script/FortniteGame.FortGameUserSettings]
PreferredRHI=DX12
bUseNanite=True
DynamicGlobalIlluminationMethod=1
ReflectionMethod=1
bUseDynamicResolution=False
FrameRateLimit=144.000000

[D3DRHIPreference]
bPreferD3D12InGame=True
"
            }
            UeGeneration::Ue4Late => {
                "\
[/Script/FortniteGame.FortGameUserSettings]
bPreferD3D12InGame=True
bUseDynamicResolution=False
FrameRateLimit=144.000000
"
            }
            UeGeneration::Ue4Legacy => {
                "\
[/Script/FortniteGame.FortGameUserSettings]
bUseDynamicResolution=False
FrameRateLimit=144.000000
"
            }
        },
    }
}

impl Default for ProjectRConfig {
    fn default() -> Self {
        Self {
            project: ProjectSection {
                name: "Project R".to_string(),
                edition: "OT1 (Alpha) - Current Season (v44.10)".to_string(),
                build_version: "44.10".to_string(),
                supported_version_range: "OT1 - 44.10".to_string(),
                auto_detect_client_version: true,
                engine_version: "UE 4.10 - UE 5.6".to_string(),
                mode: "offline_single_player".to_string(),
                progression_mode: ProgressionMode::UnlockAll,
            },
            network: NetworkSection {
                bind_address: "127.0.0.1".to_string(),
                http_eos_port: 3551,
                xmpp_ws_port: 3552,
                admin_api_port: 3553,
                gameserver_udp_port: 7777,
                net_tick_rate: 60,
            },
            storage: StorageSection {
                database_dir: "./ProjectR_Data".to_string(),
                database_file: "./ProjectR_Data/offline_vault.redb".to_string(),
                pak_data_dir: "./ProjectR_Data".to_string(),
            },
            launcher: LauncherSection {
                game_executable: "FortniteClient-Win64-Shipping.exe".to_string(),
                hook_dll: "ProjectR_Hook.dll".to_string(),
                gameserver_dll: "ProjectR_GS.dll".to_string(),
                discord_bridge: "ProjectR-Bot.exe".to_string(),
                backend_executable: "ProjectR-Backend.exe".to_string(),
            },
            economy: EconomySection {
                starting_vbucks: 13500,
                starting_return_tickets: 3,
                reward_per_elim: 0,
                reward_per_win: 0,
                reward_per_stw_mission: 0,
                reward_per_creative_15m: 0,
            },
            shop_ai: ShopAiSection {
                rotation_hours: 24,
                daily_slots: 12,
                featured_slots: 8,
                curated_bundle_slots: 4,
            },
            shield: ShieldSection {
                enabled: true,
                enforce_loopback_only: true,
                verify_dll_signatures: true,
                telemetry_interval_secs: 15,
            },
            discord: DiscordSection::default(),
            platform: PlatformSection::default(),
            era: EraSection::default(),
            ai: AiSection::default(),
            raika_api_key: None,
            raika_base_url: default_raika_base_url(),
            raika_auth_header: default_raika_auth_header(),
            raika_check_endpoint: default_raika_check_endpoint(),
        }
    }
}

impl ProjectRConfig {
    fn apply_raika_env_overrides(&mut self) {
        let key = std::env::var("RAIKA_API_KEY")
            .ok()
            .map(|v| v.trim().to_string())
            .filter(|v| !v.is_empty())
            .or_else(|| read_dotenv_value("RAIKA_API_KEY"));
        if let Some(key) = key {
            self.raika_api_key = Some(key);
        }
        let base = std::env::var("RAIKA_BASE_URL")
            .ok()
            .map(|v| v.trim().trim_end_matches('/').to_string())
            .filter(|v| !v.is_empty())
            .or_else(|| {
                read_dotenv_value("RAIKA_BASE_URL")
                    .map(|v| v.trim_end_matches('/').to_string())
                    .filter(|v| !v.is_empty())
            });
        if let Some(base) = base {
            self.raika_base_url = base;
        }
        if let Ok(header) = std::env::var("RAIKA_AUTH_HEADER") {
            let header = header.trim();
            if !header.is_empty() {
                self.raika_auth_header = header.to_string();
            }
        }
        if let Ok(endpoint) = std::env::var("RAIKA_CHECK_ENDPOINT") {
            let endpoint = endpoint.trim();
            if !endpoint.is_empty() {
                self.raika_check_endpoint = endpoint.to_string();
            }
        }
        if self.raika_base_url.trim().is_empty() {
            self.raika_base_url = default_raika_base_url();
        }
    }

    fn apply_session_env_overrides(&mut self) {
        if let Ok(mode) = std::env::var("PROJECTR_SESSION_MODE").or_else(|_| std::env::var("PROJECTR_MODE")) {
            let clean = mode.trim().to_ascii_lowercase();
            if clean == "online" || clean == "online_multiplayer" {
                self.project.mode = "online_multiplayer".to_string();
                self.platform.lan_bridge_enabled = true;
            } else if clean == "offline" || clean == "offline_single_player" {
                self.project.mode = "offline_single_player".to_string();
                self.platform.lan_bridge_enabled = false;
            }
        }
        if let Ok(ip) = std::env::var("PROJECTR_LAN_HOST_IP") {
            let clean = ip.trim();
            if is_private_lan_ipv4(clean) {
                self.platform.lan_host_ip = clean.to_string();
            }
        }
    }

    pub fn load_or_default(path: &Path) -> Self {
        let mut cfg: Self = match fs::read_to_string(path) {
            Ok(raw) => toml::from_str(&raw).unwrap_or_default(),
            Err(_) => {
                let mut cfg = Self::default();
                cfg.shield.enforce_loopback_only = true;
                cfg.network.bind_address = "127.0.0.1".to_string();
                cfg
            }
        };
        cfg.apply_session_env_overrides();
        cfg.apply_raika_env_overrides();
        let allow_lan = cfg.platform.lan_bridge_enabled || cfg.platform.target_device.requires_lan_bridge();
        cfg.shield.enforce_loopback_only = !allow_lan;
        cfg.network.bind_address = if allow_lan && is_private_lan_ipv4(&cfg.platform.lan_host_ip) {
            cfg.platform.lan_host_ip.clone()
        } else {
            "127.0.0.1".to_string()
        };
        if !is_private_lan_ipv4(&cfg.platform.lan_host_ip) {
            cfg.platform.lan_host_ip = "127.0.0.1".to_string();
        }
        cfg.network.net_tick_rate = 60;
        cfg
    }

    pub fn bind_host(&self) -> &str {
        if self.platform.lan_bridge_enabled || self.platform.target_device.requires_lan_bridge() {
            if is_private_lan_ipv4(&self.platform.lan_host_ip) {
                return self.platform.lan_host_ip.as_str();
            }
        }
        "127.0.0.1"
    }

    pub fn advertised_host(&self) -> &str {
        if (self.platform.lan_bridge_enabled || self.platform.target_device.requires_lan_bridge())
            && is_private_lan_ipv4(&self.platform.lan_host_ip)
        {
            self.platform.lan_host_ip.trim()
        } else {
            "127.0.0.1"
        }
    }

    pub fn http_bind_addr(&self) -> String {
        format!("{}:{}", self.bind_host(), self.network.http_eos_port)
    }

    pub fn xmpp_bind_addr(&self) -> String {
        format!("{}:{}", self.bind_host(), self.network.xmpp_ws_port)
    }

    pub fn admin_bind_addr(&self) -> String {
        format!("{}:{}", self.bind_host(), self.network.admin_api_port)
    }

    pub fn http_addr(&self) -> String {
        format!("127.0.0.1:{}", self.network.http_eos_port)
    }

    pub fn xmpp_addr(&self) -> String {
        format!("127.0.0.1:{}", self.network.xmpp_ws_port)
    }

    pub fn admin_addr(&self) -> String {
        format!("127.0.0.1:{}", self.network.admin_api_port)
    }

    pub fn gameserver_addr(&self) -> String {
        format!("{}:{}", self.advertised_host(), self.network.gameserver_udp_port)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Ord, PartialOrd, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum McpProfileId {
    Athena,
    CommonCore,
    Campaign,
    Theater0,
    Theater1,
    Theater2,
    Outpost,
    Outpost0,
    CollectionBookSchematics0,
    CollectionBookPeople0,
    Creative,
    Metadata,
}

impl McpProfileId {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Athena => "athena",
            Self::CommonCore => "common_core",
            Self::Campaign => "campaign",
            Self::Theater0 => "theater0",
            Self::Theater1 => "theater1",
            Self::Theater2 => "theater2",
            Self::Outpost => "outpost",
            Self::Outpost0 => "outpost0",
            Self::CollectionBookSchematics0 => "collection_book_schematics0",
            Self::CollectionBookPeople0 => "collection_book_people0",
            Self::Creative => "creative",
            Self::Metadata => "metadata",
        }
    }

    pub fn parse(raw: &str) -> Option<Self> {
        match raw {
            "athena" => Some(Self::Athena),
            "common_core" => Some(Self::CommonCore),
            "campaign" => Some(Self::Campaign),
            "theater0" => Some(Self::Theater0),
            "theater1" => Some(Self::Theater1),
            "theater2" => Some(Self::Theater2),
            "outpost" => Some(Self::Outpost),
            "outpost0" => Some(Self::Outpost0),
            "collection_book_schematics0" => Some(Self::CollectionBookSchematics0),
            "collection_book_people0" => Some(Self::CollectionBookPeople0),
            "creative" => Some(Self::Creative),
            "metadata" => Some(Self::Metadata),
            _ => None,
        }
    }

    pub fn all() -> [Self; 12] {
        [
            Self::Athena,
            Self::CommonCore,
            Self::Campaign,
            Self::Theater0,
            Self::Theater1,
            Self::Theater2,
            Self::Outpost,
            Self::Outpost0,
            Self::CollectionBookSchematics0,
            Self::CollectionBookPeople0,
            Self::Creative,
            Self::Metadata,
        ]
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McpItem {
    pub template_id: String,
    pub attributes: serde_json::Value,
    pub quantity: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McpProfile {
    pub created: DateTime<Utc>,
    pub updated: DateTime<Utc>,
    pub rvn: u64,
    pub wipe_number: u32,
    pub account_id: String,
    pub profile_id: String,
    pub version: String,
    pub items: BTreeMap<String, McpItem>,
    pub stats: serde_json::Value,
    pub command_revision: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McpProfileChange {
    pub change_type: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub item_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub item: Option<McpItem>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub value: Option<serde_json::Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McpProfileRevisionWrapper {
    pub revision: u64,
    pub profile_id: String,
    pub profile_changes_base_revision: u64,
    pub profile_changes: Vec<McpProfileChange>,
    pub profile_command_revision: u64,
    pub server_time: DateTime<Utc>,
    pub response_version: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McpResponse {
    pub profile_revision: u64,
    pub profile_id: String,
    pub profile_changes_base_revision: u64,
    pub profile_changes: Vec<McpProfileChange>,
    pub profile_command_revision: u64,
    pub server_time: DateTime<Utc>,
    pub multi_update: Vec<McpProfileRevisionWrapper>,
    pub notifications: Vec<serde_json::Value>,
    pub response_version: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PurchaseHistoryEntry {
    pub purchase_id: String,
    pub offer_id: String,
    pub template_ids: Vec<String>,
    pub total_mtx_paid: i64,
    pub purchased_at: DateTime<Utc>,
    pub refunded: bool,
    pub free_undo_eligible_until: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct QuestProgress {
    pub quest_id: String,
    pub category: QuestCategory,
    pub title: String,
    pub current: u32,
    pub target: u32,
    pub xp_reward: u32,
    pub vbucks_reward: i64,
    pub completed: bool,
    #[serde(default)]
    pub claimed: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum QuestCategory {
    Daily,
    Weekly,
    Milestone,
    Story,
    Ranked,
    Kickstart,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StwMissionNode {
    pub mission_guid: String,
    pub theater_id: String,
    pub zone_name: String,
    pub mission_name: String,
    pub recommended_power_level: u32,
    pub vbucks_reward: i64,
    pub playable: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LockerV4SlotEntry {
    pub item_id: String,
    pub template_id: String,
    pub variants: Vec<VariantSelection>,
    pub lego_style_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VariantSelection {
    pub channel: String,
    pub active: String,
    pub owned: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LockerV4Slots {
    pub character: Option<LockerV4SlotEntry>,
    pub backpack: Option<LockerV4SlotEntry>,
    pub pickaxe: Option<LockerV4SlotEntry>,
    pub glider: Option<LockerV4SlotEntry>,
    pub skydive_contrail: Option<LockerV4SlotEntry>,
    pub dance: Vec<Option<LockerV4SlotEntry>>,
    pub item_wrap: Vec<Option<LockerV4SlotEntry>>,
    pub music_pack: Option<LockerV4SlotEntry>,
    pub loading_screen: Option<LockerV4SlotEntry>,
    #[serde(default)]
    pub shoes: Option<LockerV4SlotEntry>,
    pub vehicle_body: Option<LockerV4SlotEntry>,
    #[serde(default)]
    pub car_skin: Option<LockerV4SlotEntry>,
    pub vehicle_wheel: Option<LockerV4SlotEntry>,
    #[serde(default)]
    pub car_trail: Option<LockerV4SlotEntry>,
    pub vehicle_boost: Option<LockerV4SlotEntry>,
    pub instrument_guitar: Option<LockerV4SlotEntry>,
    pub instrument_bass: Option<LockerV4SlotEntry>,
    pub instrument_drums: Option<LockerV4SlotEntry>,
    pub instrument_mic: Option<LockerV4SlotEntry>,
    pub instrument_keytar: Option<LockerV4SlotEntry>,
    pub jam_tracks: Vec<Option<LockerV4SlotEntry>>,
}

impl Default for LockerV4Slots {
    fn default() -> Self {
        Self {
            character: Some(LockerV4SlotEntry {
                item_id: "AthenaCharacter:CID_690_Athena_Commando_M_Midas_Gold".to_string(),
                template_id: "AthenaCharacter:CID_690_Athena_Commando_M_Midas_Gold".to_string(),
                variants: vec![VariantSelection {
                    channel: "Progressive".to_string(),
                    active: "Stage4_SolidGold".to_string(),
                    owned: vec![
                        "Stage1".to_string(),
                        "Stage2".to_string(),
                        "Stage3".to_string(),
                        "Stage4_SolidGold".to_string(),
                    ],
                }],
                lego_style_id: Some("Juno_CID_690_Midas_Gold".to_string()),
            }),
            backpack: None,
            pickaxe: Some(LockerV4SlotEntry {
                item_id: "AthenaPickaxe:DefaultPickaxe".to_string(),
                template_id: "AthenaPickaxe:DefaultPickaxe".to_string(),
                variants: vec![],
                lego_style_id: None,
            }),
            glider: Some(LockerV4SlotEntry {
                item_id: "AthenaGlider:DefaultGlider".to_string(),
                template_id: "AthenaGlider:DefaultGlider".to_string(),
                variants: vec![],
                lego_style_id: None,
            }),
            skydive_contrail: None,
            dance: vec![None; 6],
            item_wrap: vec![None; 7],
            music_pack: None,
            loading_screen: None,
            shoes: None,
            vehicle_body: Some(LockerV4SlotEntry {
                item_id: "VehicleCosmetics_Body:CarBody_Octane_Classic".to_string(),
                template_id: "VehicleCosmetics_Body:CarBody_Octane_Classic".to_string(),
                variants: vec![],
                lego_style_id: None,
            }),
            car_skin: None,
            vehicle_wheel: None,
            car_trail: None,
            vehicle_boost: None,
            instrument_guitar: Some(LockerV4SlotEntry {
                item_id: "SparksGuitar:Sparks_Guitar_Classic".to_string(),
                template_id: "SparksGuitar:Sparks_Guitar_Classic".to_string(),
                variants: vec![],
                lego_style_id: None,
            }),
            instrument_bass: None,
            instrument_drums: None,
            instrument_mic: None,
            instrument_keytar: None,
            jam_tracks: vec![None; 8],
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LockerV4Loadout {
    pub loadout_id: String,
    pub deployment_id: String,
    pub account_id: String,
    pub name: String,
    pub active: bool,
    pub slots: LockerV4Slots,
    pub updated_at: DateTime<Utc>,
}

/// Creator toggles shared by the web portal (`portal_vault.json`), the launcher,
/// the Rust backend, the hook and the gameserver.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PortalSyncSettings {
    #[serde(default)]
    pub disable_marks: bool,
    #[serde(default)]
    pub classic_emote_wheel: bool,
    #[serde(default = "default_portal_victory_crowns")]
    pub victory_crowns: u32,
    #[serde(default = "default_portal_ranked_rank")]
    pub ranked_rank: String,
}

pub fn default_portal_victory_crowns() -> u32 {
    2840
}

pub fn default_portal_ranked_rank() -> String {
    "Unreal #1".to_string()
}

impl Default for PortalSyncSettings {
    fn default() -> Self {
        Self {
            disable_marks: false,
            classic_emote_wheel: false,
            victory_crowns: default_portal_victory_crowns(),
            ranked_rank: default_portal_ranked_rank(),
        }
    }
}

impl PortalSyncSettings {
    pub fn sanitized(mut self) -> Self {
        self.victory_crowns = self.victory_crowns.min(99_999);
        self.ranked_rank = sanitize_portal_ranked_rank(&self.ranked_rank);
        self
    }
}

pub fn sanitize_portal_ranked_rank(raw: &str) -> String {
    let cleaned: String = raw
        .trim()
        .chars()
        .filter(|c| !c.is_control())
        .take(32)
        .collect();
    let cleaned = cleaned.trim().to_string();
    if cleaned.is_empty() {
        default_portal_ranked_rank()
    } else {
        cleaned
    }
}

/// Infinite Royale progression (Fortnite Infinite v44.10+).
/// A Battle Royale win turns the player into an Infinite. The winning loadout is
/// carried into the next Barrier Bay drop with an Infinite aura and Infinite-rarity loot.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct InfiniteRoyaleState {
    #[serde(default)]
    pub is_infinite: bool,
    #[serde(default)]
    pub infinite_level: u32,
    #[serde(default)]
    pub last_win_match_id: String,
    #[serde(default)]
    pub playlist_id: String,
    #[serde(default)]
    pub loadout: serde_json::Value,
    #[serde(default)]
    pub updated_at: Option<DateTime<Utc>>,
}

impl Default for InfiniteRoyaleState {
    fn default() -> Self {
        Self {
            is_infinite: false,
            infinite_level: 0,
            last_win_match_id: String::new(),
            playlist_id: String::new(),
            loadout: serde_json::Value::Null,
            updated_at: None,
        }
    }
}

/// One pass track (Infinite Battle Pass, OG Pass, LEGO Pass, Festival Pass).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LobbyPassState {
    #[serde(default)]
    pub id: String,
    #[serde(default)]
    pub name: String,
    #[serde(default = "default_pass_level")]
    pub level: u32,
    #[serde(default)]
    pub xp: u64,
    #[serde(default)]
    pub premium: bool,
    #[serde(default)]
    pub claimed_tiers: Vec<u32>,
    #[serde(default)]
    pub tier_skips: u32,
    #[serde(default)]
    pub updated_at: Option<DateTime<Utc>>,
}

fn default_pass_level() -> u32 {
    1
}

impl Default for LobbyPassState {
    fn default() -> Self {
        Self {
            id: String::new(),
            name: String::new(),
            level: 1,
            xp: 0,
            premium: false,
            claimed_tiers: Vec::new(),
            tier_skips: 0,
            updated_at: None,
        }
    }
}

impl LobbyPassState {
    pub fn is_claimed(&self, tier: u32) -> bool {
        self.claimed_tiers.contains(&tier)
    }
}

/// The four v44.10+ passes tracked at the same time.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct LobbyPassesState {
    #[serde(default)]
    pub infinite: LobbyPassState,
    #[serde(default)]
    pub og: LobbyPassState,
    #[serde(default)]
    pub lego: LobbyPassState,
    #[serde(default)]
    pub festival: LobbyPassState,
}

impl LobbyPassesState {
    pub fn get(&self, pass_id: &str) -> Option<&LobbyPassState> {
        match normalize_pass_key(pass_id) {
            "infinite" => Some(&self.infinite),
            "og" => Some(&self.og),
            "lego" => Some(&self.lego),
            "festival" => Some(&self.festival),
            _ => None,
        }
    }

    pub fn get_mut(&mut self, pass_id: &str) -> Option<&mut LobbyPassState> {
        match normalize_pass_key(pass_id) {
            "infinite" => Some(&mut self.infinite),
            "og" => Some(&mut self.og),
            "lego" => Some(&mut self.lego),
            "festival" => Some(&mut self.festival),
            _ => None,
        }
    }
}

/// Map a pass id/name/alias to a stable key.
pub fn normalize_pass_key(raw: &str) -> &'static str {
    let lower = raw.trim().to_ascii_lowercase();
    if lower.contains("festival") {
        "festival"
    } else if lower.contains("lego") {
        "lego"
    } else if lower == "og" || lower.contains("og_pass") || lower.contains("og pass") {
        "og"
    } else if lower.contains("infinite") || lower.contains("battle") {
        "infinite"
    } else {
        ""
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct SpriteDeckEntry {
    #[serde(default)]
    pub id: String,
    #[serde(default)]
    pub element: String,
    #[serde(default)]
    pub discovered: bool,
    #[serde(default)]
    pub variant: String,
    #[serde(default)]
    pub mastery: String,
    #[serde(default)]
    pub eliminations: u32,
}

/// SpriteDeck: discovered sprites, elemental variants and Infinite elimination milestones.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct SpriteDeckState {
    #[serde(default)]
    pub sprites: BTreeMap<String, SpriteDeckEntry>,
    #[serde(default)]
    pub infinite_eliminations: u32,
    #[serde(default)]
    pub milestones_claimed: Vec<u32>,
    #[serde(default)]
    pub updated_at: Option<DateTime<Utc>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RecentlyPlayedEntry {
    pub mnemonic: String,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub playlist_id: String,
    pub played_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct CompeteScoreEntry {
    #[serde(default)]
    pub event_id: String,
    #[serde(default)]
    pub match_id: String,
    #[serde(default)]
    pub placement: u32,
    #[serde(default)]
    pub eliminations: u32,
    #[serde(default)]
    pub points: u32,
    #[serde(default)]
    pub recorded_at: Option<DateTime<Utc>>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct ReplayEntry {
    #[serde(default)]
    pub replay_id: String,
    #[serde(default)]
    pub match_id: String,
    #[serde(default)]
    pub playlist_id: String,
    #[serde(default)]
    pub outcome: String,
    #[serde(default)]
    pub eliminations: u32,
    #[serde(default)]
    pub duration_seconds: u32,
    #[serde(default)]
    pub recorded_at: Option<DateTime<Utc>>,
    #[serde(default)]
    pub metadata: serde_json::Value,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Default)]
#[serde(default)]
pub struct RankedModeState {
    pub mode: String,
    pub current_rank: String,
    pub peak_rank: String,
    pub placement: u32,
    pub tier: u32,
    pub unreal: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Default)]
#[serde(default)]
pub struct RankedSeasonState {
    pub season: u32,
    pub season_key: String,
    pub active_mode: String,
    pub modes: BTreeMap<String, RankedModeState>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Default)]
#[serde(default)]
pub struct ArenaSeasonState {
    pub season: u32,
    pub season_key: String,
    pub division: u32,
    pub division_label: String,
    pub hype: u32,
    pub champion_iii: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Default)]
#[serde(default)]
pub struct RankedMatchResult {
    pub match_id: String,
    pub playlist_id: String,
    pub mode: String,
    pub season: u32,
    pub previous_rank: String,
    pub new_rank: String,
    pub peak_rank: String,
    pub placement: u32,
    pub rank_up: bool,
    pub unreal: bool,
    pub recorded_at: Option<DateTime<Utc>>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Default)]
#[serde(default)]
pub struct CompetitiveState {
    pub placement: u32,
    pub active_season: u32,
    pub active_arena_season: u32,
    pub modern_seasons: BTreeMap<String, RankedSeasonState>,
    pub arena_seasons: BTreeMap<String, ArenaSeasonState>,
    pub last_match: Option<RankedMatchResult>,
    pub updated_at: Option<DateTime<Utc>>,
}

/// v44.10+ lobby tab state: passes, SpriteDeck, library, Compete, Career,
/// LEGO/Festival world persistence and custom 1v1 arena settings.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct LobbyState {
    #[serde(default)]
    pub passes: LobbyPassesState,
    #[serde(default)]
    pub spritedeck: SpriteDeckState,
    #[serde(default)]
    pub favorites: Vec<String>,
    #[serde(default)]
    pub recently_played: Vec<RecentlyPlayedEntry>,
    #[serde(default)]
    pub compete_scores: Vec<CompeteScoreEntry>,
    #[serde(default)]
    pub replays: Vec<ReplayEntry>,
    #[serde(default)]
    pub lego: serde_json::Value,
    #[serde(default)]
    pub festival: serde_json::Value,
    #[serde(default)]
    pub arena: serde_json::Value,
    #[serde(default)]
    pub competitive: CompetitiveState,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AccountVault {
    pub account_id: String,
    pub display_name: String,
    pub progression_mode: ProgressionMode,
    pub vbucks: i64,
    pub return_tickets: u32,
    pub battle_pass_level: u32,
    pub battle_stars: u32,
    pub xp: u64,
    pub solid_gold_peely_level: u32,
    pub scratched_8ball_percent: u8,
    pub stw_power_level: u32,
    pub stw_twine_peaks_unlocked: bool,
    #[serde(default)]
    pub stw_max_applied: bool,
    #[serde(default = "default_stw_tier_mode")]
    pub stw_tier_mode: String,
    #[serde(default = "default_stw_perk_mode")]
    pub stw_perk_mode: String,
    #[serde(default = "default_true")]
    pub stw_include_founders: bool,
    pub profiles: BTreeMap<String, McpProfile>,
    pub locker_v4_loadouts: BTreeMap<String, LockerV4Loadout>,
    pub active_locker_v4_id: String,
    pub purchase_history: Vec<PurchaseHistoryEntry>,
    pub quests: Vec<QuestProgress>,
    pub stw_missions: Vec<StwMissionNode>,
    #[serde(default)]
    pub portal_sync: PortalSyncSettings,
    #[serde(default = "default_selected_playlist")]
    pub selected_playlist: String,
    #[serde(default)]
    pub infinite_royale: InfiniteRoyaleState,
    #[serde(default)]
    pub lobby: LobbyState,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

fn default_stw_tier_mode() -> String {
    "auto_era_max".to_string()
}

pub fn default_selected_playlist() -> String {
    "Playlist_DefaultSolo".to_string()
}

fn default_stw_perk_mode() -> String {
    "standard_godroll".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ShopAiEntry {
    pub offer_id: String,
    pub dev_name: String,
    pub title: String,
    pub description: String,
    pub category: String,
    pub template_ids: Vec<String>,
    pub price_vbucks: i64,
    pub ai_affinity_score: f32,
    pub bundle: bool,
    pub lego_compatible: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ShopAiCatalog {
    pub rotation_id: String,
    pub generated_at: DateTime<Utc>,
    pub expires_at: DateTime<Utc>,
    pub curator_summary: String,
    pub featured: Vec<ShopAiEntry>,
    pub daily: Vec<ShopAiEntry>,
    pub curated_bundles: Vec<ShopAiEntry>,
    #[serde(default)]
    pub seed: u64,
    #[serde(default)]
    pub lockout_until: Option<DateTime<Utc>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PurchaseCatalogRequest {
    pub offer_id: String,
    pub currency: String,
    pub expected_total_price: i64,
    pub game_context: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RefundMtxRequest {
    pub purchase_id: String,
    pub use_free_undo: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MatchRewardRequest {
    pub account_id: Option<String>,
    pub mode: MatchRewardMode,
    pub eliminations: u32,
    pub victory_royale: bool,
    pub creative_minutes: u32,
    pub stw_mission_completed: bool,
    pub xp_earned: Option<u64>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum MatchRewardMode {
    BattleRoyale,
    SaveTheWorld,
    Creative,
    PartyRoyale,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MatchRewardResponse {
    pub account_id: String,
    pub vbucks_awarded: i64,
    pub new_vbucks_balance: i64,
    pub new_battle_pass_level: u32,
    pub new_xp: u64,
    pub breakdown: MatchRewardBreakdown,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MatchRewardBreakdown {
    pub elimination_vbucks: i64,
    pub win_vbucks: i64,
    pub stw_vbucks: i64,
    pub creative_party_vbucks: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "action", rename_all = "snake_case")]
pub enum AdminLockerCommand {
    Grant {
        account_id: Option<String>,
        template_id: String,
        quantity: Option<i64>,
        variants: Option<Vec<VariantSelection>>,
    },
    Revoke {
        account_id: Option<String>,
        template_id: String,
    },
    Pack {
        account_id: Option<String>,
        pack_id: String,
    },
    Bulk {
        account_id: Option<String>,
        template_ids: Vec<String>,
    },
    ProgressiveLevel {
        account_id: Option<String>,
        template_id: String,
        level: u32,
    },
    SetVbucks {
        account_id: Option<String>,
        amount: i64,
    },
    ResetRefundTickets {
        account_id: Option<String>,
        tickets: Option<u32>,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AdminModeToggleRequest {
    pub account_id: Option<String>,
    pub progression_mode: ProgressionMode,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AdminSeasonRequest {
    pub account_id: Option<String>,
    pub build_version: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ShieldTelemetryEvent {
    pub event_id: String,
    pub timestamp: DateTime<Utc>,
    pub process_name: String,
    pub loopback_verified: bool,
    pub hook_integrity_ok: bool,
    pub gameserver_tick_rate: u32,
    pub status: ShieldStatus,
    pub message: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ShieldStatus {
    Nominal,
    Warning,
    Blocked,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ShieldIntegrityReport {
    pub shield_version: String,
    pub offline_isolated: bool,
    pub bound_endpoints: Vec<String>,
    pub total_events: usize,
    pub last_event: Option<ShieldTelemetryEvent>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LauncherRemoteState {
    pub pending_action: Option<String>,
    pub build_version: String,
    pub playlist_id: String,
    pub bot_count: u32,
    pub inject_gameserver: bool,
    pub session_active: bool,
    #[serde(default)]
    pub build_folder: Option<String>,
    #[serde(default)]
    pub pak_source_path: Option<String>,
    pub last_requested_by: Option<String>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LauncherRemoteRequest {
    pub action: Option<String>,
    pub build_version: Option<String>,
    pub playlist_id: Option<String>,
    pub bot_count: Option<u32>,
    pub inject_gameserver: Option<bool>,
    pub session_active: Option<bool>,
    pub target_device: Option<TargetDevicePlatform>,
    pub lan_host_ip: Option<String>,
    pub build_folder: Option<String>,
    pub pak_source_path: Option<String>,
    pub requested_by: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AssetVariantInfo {
    pub channel: String,
    pub tag: String,
    pub name: String,
    pub png_path: Option<String>,
    pub source_url: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AssetManifestEntry {
    pub template_id: String,
    pub bare_id: String,
    pub category: String,
    pub name: String,
    pub rarity_backend: String,
    pub series_backend: Option<String>,
    pub chapter: Option<String>,
    pub season: Option<String>,
    pub gg_id: Option<String>,
    pub source_png_url: Option<String>,
    pub local_png_path: String,
    pub sha256: String,
    pub clean_released: bool,
    pub exclusive: bool,
    pub variants: Vec<AssetVariantInfo>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CosmeticPreset {
    pub account_id: String,
    pub name: String,
    pub character: Option<String>,
    pub backpack: Option<String>,
    pub pickaxe: Option<String>,
    pub glider: Option<String>,
    pub contrail: Option<String>,
    pub wrap: Option<String>,
    pub kicks: Option<String>,
    pub emotes: Vec<String>,
    pub banner_icon: Option<String>,
    pub banner_color: Option<String>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum StwFounderTier {
    Standard,
    Deluxe,
    SuperDeluxe,
    Limited,
    Ultimate,
}

impl StwFounderTier {
    pub fn parse(raw: &str) -> Option<Self> {
        match raw.trim().to_ascii_lowercase().as_str() {
            "standard" => Some(Self::Standard),
            "deluxe" => Some(Self::Deluxe),
            "super_deluxe" | "superdeluxe" | "super-deluxe" => Some(Self::SuperDeluxe),
            "limited" => Some(Self::Limited),
            "ultimate" => Some(Self::Ultimate),
            _ => None,
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Standard => "standard",
            Self::Deluxe => "deluxe",
            Self::SuperDeluxe => "super_deluxe",
            Self::Limited => "limited",
            Self::Ultimate => "ultimate",
        }
    }

    pub fn label(self) -> &'static str {
        match self {
            Self::Standard => "Standard Founder's Pack",
            Self::Deluxe => "Deluxe Founder's Pack",
            Self::SuperDeluxe => "Super Deluxe Founder's Pack",
            Self::Limited => "Limited Edition Founder's Pack",
            Self::Ultimate => "Ultimate Edition Founder's Pack",
        }
    }
}

/// HMAC-SHA256 as lowercase hex. Used to sign Infinite Royale handoff payloads.
pub fn hmac_sha256_hex(secret: &[u8], message: &[u8]) -> String {
    use sha2::{Digest, Sha256};
    const BLOCK_SIZE: usize = 64;
    let mut key = if secret.len() > BLOCK_SIZE {
        Sha256::digest(secret).to_vec()
    } else {
        secret.to_vec()
    };
    key.resize(BLOCK_SIZE, 0);
    let mut inner = Vec::with_capacity(BLOCK_SIZE + message.len());
    let mut outer = Vec::with_capacity(BLOCK_SIZE + 32);
    for byte in &key {
        inner.push(byte ^ 0x36);
        outer.push(byte ^ 0x5c);
    }
    inner.extend_from_slice(message);
    let inner_hash = Sha256::digest(&inner);
    outer.extend_from_slice(&inner_hash);
    let outer_hash = Sha256::digest(&outer);
    let mut hex = String::with_capacity(64);
    for byte in outer_hash {
        use std::fmt::Write as _;
        let _ = write!(&mut hex, "{byte:02x}");
    }
    hex
}

pub fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    let max_len = a.len().max(b.len());
    let mut diff = (a.len() ^ b.len()) as u8;
    for i in 0..max_len {
        let ab = if i < a.len() { a[i] } else { 0 };
        let bb = if i < b.len() { b[i] } else { 0 };
        diff |= ab ^ bb;
    }
    diff == 0 && !a.is_empty()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn constant_time_eq_validates_exact_non_empty_secrets() {
        assert!(constant_time_eq(b"secret123", b"secret123"));
        assert!(!constant_time_eq(b"secret123", b"secret124"));
        assert!(!constant_time_eq(b"short", b"longer_secret"));
        assert!(!constant_time_eq(b"", b""));
    }

    #[test]
    fn build_version_and_lan_ip_validation() {
        assert!(is_supported_build_version("OT1"));
        assert!(is_supported_build_version("13.40"));
        assert!(is_supported_build_version("v44.10"));
        assert!(!is_supported_build_version("99.00"));
        assert_eq!(parse_major_minor("13.40"), (13, 40));

        assert!(is_private_lan_ipv4("127.0.0.1"));
        assert!(is_private_lan_ipv4("192.168.1.50"));
        assert!(is_private_lan_ipv4("10.0.0.12"));
        assert!(!is_private_lan_ipv4("8.8.8.8"));
    }
}
