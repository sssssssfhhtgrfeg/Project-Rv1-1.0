use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::io::Read;
use std::path::Path;

use crate::{is_ot_build_version, parse_major_minor};

pub const CREATIVE_MAX_ISLAND_SLOTS: u8 = 10;
pub const CREATIVE_MAX_CHANNELS: u16 = 300;
pub const CREATIVE_MAX_MEMORY: u32 = 100_000;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CreativeEventMode {
    None,
    Channels,
    DirectBinding,
}

impl Default for CreativeEventMode {
    fn default() -> Self {
        Self::None
    }
}

impl CreativeEventMode {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::None => "none",
            Self::Channels => "channels",
            Self::DirectBinding => "direct_binding",
        }
    }

    pub fn parse(raw: &str) -> Self {
        match raw.trim().to_ascii_lowercase().as_str() {
            "channels" | "channel" => Self::Channels,
            "direct_binding" | "direct" | "events" => Self::DirectBinding,
            _ => Self::None,
        }
    }
}

/// Returns whether a Fortnite build supports Creative 1.0 (v7.00 through v44.10+).
pub fn supports_creative_v1(version: &str) -> bool {
    if is_ot_build_version(version) {
        return false;
    }
    let (major, _) = parse_major_minor(version);
    major >= 7
}

/// Ch1 S7 (v7.00) through Ch3 S3 (v21.50) use Channels (1..=300);
/// Ch3 S4 (v22.00) through Ch7 / Infinite (v44.10+) use Direct Event Binding.
pub fn creative_event_mode_for_version(version: &str) -> CreativeEventMode {
    if !supports_creative_v1(version) {
        return CreativeEventMode::None;
    }
    let (major, _) = parse_major_minor(version);
    if major <= 21 {
        CreativeEventMode::Channels
    } else {
        CreativeEventMode::DirectBinding
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CreativeAssetCategory {
    PlaysetPrefab,
    PlaysetGallery,
    Device,
    IslandTemplate,
    CreativeProp,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CreativeAssetEntry {
    pub build_label: String,
    pub category: CreativeAssetCategory,
    pub asset_name: String,
    pub class_path: String,
    pub memory_cost: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CreativeCatalogManifest {
    pub build_label: String,
    pub generated_at: DateTime<Utc>,
    pub event_mode: CreativeEventMode,
    pub pak_files_scanned: usize,
    pub utoc_files_scanned: usize,
    pub entries: Vec<CreativeAssetEntry>,
}

impl CreativeCatalogManifest {
    pub fn contains_asset(&self, asset_name_or_path: &str) -> bool {
        let needle = asset_name_or_path.trim().to_ascii_lowercase();
        if needle.is_empty() {
            return false;
        }
        self.entries.iter().any(|e| {
            e.asset_name.to_ascii_lowercase() == needle
                || e.class_path.to_ascii_lowercase() == needle
                || e.class_path.to_ascii_lowercase().ends_with(&needle)
        })
    }

    pub fn fallback_for_category(&self, category: CreativeAssetCategory) -> Option<&CreativeAssetEntry> {
        self.entries.iter().find(|e| e.category == category)
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CreativePlacedActor {
    pub actor_id: String,
    pub asset_name: String,
    pub class_path: String,
    pub category: CreativeAssetCategory,
    pub location: [f64; 3],
    pub rotation: [f64; 3],
    pub scale: [f64; 3],
    pub memory_cost: u32,
    #[serde(default)]
    pub property_overrides: BTreeMap<String, String>,
    #[serde(default)]
    pub channel_bindings: Vec<CreativeChannelBinding>,
    #[serde(default)]
    pub direct_bindings: Vec<CreativeDirectBinding>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CreativeChannelBinding {
    pub event_name: String,
    pub channel: u16,
    pub direction: String, // "transmit" | "receive"
    pub target_function: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CreativeDirectBinding {
    pub source_actor_id: String,
    pub source_event: String,
    pub target_actor_id: String,
    pub target_function: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct CreativeIslandActorsPayload {
    pub schema_version: u32,
    pub current_memory: u32,
    pub max_memory: u32,
    pub actors: Vec<CreativePlacedActor>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CreativeIslandSlot {
    pub slot_index: u8,
    pub island_code: String,
    pub title: String,
    pub description: String,
    pub template_id: String,
    pub min_build: String,
    pub max_build: String,
    pub settings_json: serde_json::Value,
    /// zstd-compressed UTF-8 JSON bytes of `CreativeIslandActorsPayload`.
    pub actors_blob: Vec<u8>,
    pub published: bool,
    #[serde(default)]
    pub deleted: bool,
    #[serde(default)]
    pub deleted_at: Option<DateTime<Utc>>,
    pub updated_at: DateTime<Utc>,
}

impl CreativeIslandSlot {
    pub fn default_for_slot(account_id: &str, slot_index: u8, build_version: &str) -> Self {
        let clamped_slot = slot_index.clamp(1, CREATIVE_MAX_ISLAND_SLOTS);
        let payload = CreativeIslandActorsPayload {
            schema_version: 1,
            current_memory: 0,
            max_memory: CREATIVE_MAX_MEMORY,
            actors: Vec::new(),
        };
        let actors_blob = compress_island_payload(&payload).unwrap_or_default();
        Self {
            slot_index: clamped_slot,
            island_code: generate_island_code(account_id, clamped_slot),
            title: format!("Creative Island {clamped_slot}"),
            description: "Self-hosted Project R Creative 1.0 Island".to_string(),
            template_id: "Athena_Creative_Meadow_01".to_string(),
            min_build: "7.00".to_string(),
            max_build: build_version.trim().to_string(),
            settings_json: serde_json::json!({
                "time_limit_seconds": 0,
                "join_in_progress": "spawn",
                "spawn_limit": 0,
                "max_health": 100,
                "max_shield": 100,
                "infinite_ammo": false,
                "infinite_resources": false,
                "environment_damage": "all",
                "allow_building": "all",
                "fall_damage": true,
                "glider_redeploy": true,
                "gravity": "normal",
                "time_of_day": "default",
                "fog_thickness": "default",
                "win_condition": "most_eliminations"
            }),
            actors_blob,
            published: false,
            deleted: false,
            deleted_at: None,
            updated_at: Utc::now(),
        }
    }

    pub fn decode_actors_payload(&self) -> Result<CreativeIslandActorsPayload, String> {
        if self.actors_blob.is_empty() {
            return Ok(CreativeIslandActorsPayload {
                schema_version: 1,
                current_memory: 0,
                max_memory: CREATIVE_MAX_MEMORY,
                actors: Vec::new(),
            });
        }
        decompress_island_payload(&self.actors_blob)
    }

    pub fn encode_actors_payload(
        &mut self,
        payload: &CreativeIslandActorsPayload,
    ) -> Result<(), String> {
        self.actors_blob = compress_island_payload(payload)?;
        self.updated_at = Utc::now();
        Ok(())
    }
}

pub fn compress_island_payload(payload: &CreativeIslandActorsPayload) -> Result<Vec<u8>, String> {
    let raw = serde_json::to_vec(payload).map_err(|e| format!("serialize creative actors: {e}"))?;
    zstd::encode_all(raw.as_slice(), 3).map_err(|e| format!("zstd compress creative actors: {e}"))
}

pub fn decompress_island_payload(blob: &[u8]) -> Result<CreativeIslandActorsPayload, String> {
    let mut decoder =
        zstd::Decoder::new(blob).map_err(|e| format!("zstd init decoder: {e}"))?;
    let mut decompressed = Vec::new();
    decoder
        .read_to_end(&mut decompressed)
        .map_err(|e| format!("zstd decompress creative actors: {e}"))?;
    serde_json::from_slice(&decompressed)
        .map_err(|e| format!("deserialize creative actors: {e}"))
}

/// Normalizes a 12-digit mnemonic into `XXXX-XXXX-XXXX` if valid.
pub fn normalize_island_code(raw: &str) -> Option<String> {
    let digits: String = raw
        .chars()
        .filter(|c| c.is_ascii_digit())
        .collect();
    if digits.len() != 12 {
        return None;
    }
    Some(format!(
        "{}-{}-{}",
        &digits[0..4],
        &digits[4..8],
        &digits[8..12]
    ))
}

pub fn is_valid_island_code(raw: &str) -> bool {
    let trimmed = raw.trim();
    if trimmed.len() != 14 {
        return false;
    }
    let bytes = trimmed.as_bytes();
    bytes[4] == b'-'
        && bytes[9] == b'-'
        && bytes[0..4].iter().all(|b| b.is_ascii_digit())
        && bytes[5..9].iter().all(|b| b.is_ascii_digit())
        && bytes[10..14].iter().all(|b| b.is_ascii_digit())
}

/// Generates a deterministic 12-digit `XXXX-XXXX-XXXX` code from account + slot.
pub fn generate_island_code(account_id: &str, slot_index: u8) -> String {
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    for byte in account_id.trim().as_bytes() {
        hash ^= *byte as u64;
        hash = hash.wrapping_mul(0x0100_0000_01b3);
    }
    hash ^= (slot_index as u64).wrapping_mul(0x9e37_79b9_7f4a_7c15);
    hash = hash.wrapping_mul(0xbf58_476d_1ce4_e5b9);
    let a = (hash % 9000) + 1000;
    let b = ((hash >> 16) % 9000) + 1000;
    let c = ((hash >> 32) % 9000) + 1000;
    format!("{a:04}-{b:04}-{c:04}")
}

/// Filters or substitutes incompatible assets when loading an island on an earlier/different build.
pub fn filter_or_substitute_actors(
    payload: &CreativeIslandActorsPayload,
    manifest: &CreativeCatalogManifest,
) -> (CreativeIslandActorsPayload, usize, usize) {
    if manifest.entries.is_empty() {
        return (payload.clone(), 0, 0);
    }

    let mut result_actors = Vec::with_capacity(payload.actors.len());
    let mut substituted = 0usize;
    let mut dropped = 0usize;
    let mut total_memory: u32 = 0;

    for actor in &payload.actors {
        if manifest.contains_asset(&actor.asset_name) || manifest.contains_asset(&actor.class_path) {
            total_memory = total_memory.saturating_add(actor.memory_cost);
            result_actors.push(actor.clone());
            continue;
        }

        if let Some(fallback) = manifest.fallback_for_category(actor.category) {
            let mut replaced = actor.clone();
            replaced.asset_name = fallback.asset_name.clone();
            replaced.class_path = fallback.class_path.clone();
            replaced.memory_cost = fallback.memory_cost;
            total_memory = total_memory.saturating_add(replaced.memory_cost);
            result_actors.push(replaced);
            substituted += 1;
        } else {
            dropped += 1;
        }
    }

    (
        CreativeIslandActorsPayload {
            schema_version: payload.schema_version,
            current_memory: total_memory.min(payload.max_memory.max(CREATIVE_MAX_MEMORY)),
            max_memory: payload.max_memory.max(CREATIVE_MAX_MEMORY),
            actors: result_actors,
        },
        substituted,
        dropped,
    )
}

pub fn classify_creative_asset_name(name: &str, raw_path: &str) -> Option<(CreativeAssetCategory, u32)> {
    let upper_name = name.to_ascii_uppercase();
    let upper_path = raw_path.to_ascii_uppercase();

    if upper_name.starts_with("PG_") || upper_path.contains("/PLAYSETS/GALLERIES/") {
        return Some((CreativeAssetCategory::PlaysetGallery, 450));
    }
    if upper_name.starts_with("PID_")
        || upper_name.starts_with("ATHENA_PLAYSET_")
        || upper_path.contains("/PLAYSETS/PREFABS/")
        || upper_path.contains("/PLAYSETS/")
    {
        return Some((CreativeAssetCategory::PlaysetPrefab, 1200));
    }
    if upper_name.starts_with("CP_DEVICE_")
        || upper_name.starts_with("B_DEVICE_")
        || upper_path.contains("/CREATIVE/DEVICES/")
        || upper_path.contains("/DEVICES/")
    {
        return Some((CreativeAssetCategory::Device, 350));
    }
    if upper_name.starts_with("CREATIVE_ISLAND_")
        || upper_name.starts_with("ATHENA_CREATIVE_")
        || upper_path.contains("/CREATIVE/MAPS/")
        || upper_path.contains("/ISLANDTEMPLATES/")
    {
        return Some((CreativeAssetCategory::IslandTemplate, 0));
    }
    if upper_name.starts_with("CP_PROP_")
        || upper_name.starts_with("ATHENA_PROP_CREATIVE_")
        || upper_path.contains("/CREATIVE/PROPS/")
    {
        return Some((CreativeAssetCategory::CreativeProp, 25));
    }
    None
}

fn is_valid_asset_token_byte(b: u8) -> bool {
    b.is_ascii_alphanumeric() || matches!(b, b'_' | b'/' | b'.' | b'-')
}

/// Extracts Creative asset entries directly from binary `.pak` index sections, `.utoc` TOC strings,
/// or uncompressed UE package tables without requiring external tools.
pub fn extract_creative_entries_from_bytes(
    bytes: &[u8],
    build_label: &str,
) -> Vec<CreativeAssetEntry> {
    let mut seen: BTreeSet<String> = BTreeSet::new();
    let mut entries = Vec::new();
    let prefixes: [&[u8]; 7] = [
        b"PID_",
        b"PG_",
        b"CP_Device_",
        b"B_Device_",
        b"Creative_Island_",
        b"Athena_Creative_",
        b"CP_Prop_",
    ];

    for (idx, window) in bytes.windows(4).enumerate() {
        let matched_prefix = prefixes.iter().any(|p| {
            idx + p.len() <= bytes.len()
                && bytes[idx..idx + p.len()].eq_ignore_ascii_case(p)
        });
        if !matched_prefix && window != b"/Cre" && window != b"/Pla" {
            continue;
        }

        // Walk backward to capture containing /Game/... or /Creative/... path if present.
        let mut start = idx;
        while start > 0 && is_valid_asset_token_byte(bytes[start - 1]) {
            start -= 1;
            if idx - start > 180 {
                break;
            }
        }
        let mut end = idx;
        while end < bytes.len() && is_valid_asset_token_byte(bytes[end]) {
            end += 1;
            if end - start > 240 {
                break;
            }
        }

        let Ok(token) = std::str::from_utf8(&bytes[start..end]) else {
            continue;
        };
        let cleaned = token.trim_matches(|c: char| !c.is_ascii_alphanumeric() && c != '/' && c != '_');
        if cleaned.len() < 5 {
            continue;
        }

        let asset_name = cleaned
            .rsplit('/')
            .next()
            .unwrap_or(cleaned)
            .split('.')
            .next()
            .unwrap_or(cleaned)
            .to_string();

        if asset_name.len() < 5 {
            continue;
        }

        let Some((category, memory_cost)) = classify_creative_asset_name(&asset_name, cleaned) else {
            continue;
        };

        let key = format!("{:?}:{}", category, asset_name.to_ascii_lowercase());
        if !seen.insert(key) {
            continue;
        }

        let class_path = if cleaned.starts_with('/') {
            format!("{cleaned}.{asset_name}_C")
        } else {
            match category {
                CreativeAssetCategory::PlaysetPrefab => {
                    format!("/Game/Creative/Playsets/Prefabs/{asset_name}.{asset_name}")
                }
                CreativeAssetCategory::PlaysetGallery => {
                    format!("/Game/Creative/Playsets/Galleries/{asset_name}.{asset_name}")
                }
                CreativeAssetCategory::Device => {
                    format!("/Game/Creative/Devices/{asset_name}.{asset_name}_C")
                }
                CreativeAssetCategory::IslandTemplate => {
                    format!("/Game/Creative/Maps/{asset_name}.{asset_name}")
                }
                CreativeAssetCategory::CreativeProp => {
                    format!("/Game/Creative/Props/{asset_name}.{asset_name}_C")
                }
            }
        };

        entries.push(CreativeAssetEntry {
            build_label: build_label.to_string(),
            category,
            asset_name,
            class_path,
            memory_cost,
        });
    }

    entries
}

/// Scans a Fortnite `Content/Paks` directory (supports `.pak`, `.utoc`, and loose `.uasset` metadata)
/// and returns a `CreativeCatalogManifest` for the active build.
pub fn scan_creative_assets_in_pak_dir(
    paks_dir: &Path,
    build_label: &str,
) -> Result<CreativeCatalogManifest, String> {
    if !paks_dir.exists() {
        return Err(format!("Paks directory does not exist: {}", paks_dir.display()));
    }

    let mut pak_files_scanned = 0usize;
    let mut utoc_files_scanned = 0usize;
    let mut dedup: BTreeMap<String, CreativeAssetEntry> = BTreeMap::new();

    let dir_entries = fs::read_dir(paks_dir)
        .map_err(|e| format!("Failed reading Paks directory {}: {e}", paks_dir.display()))?;

    for entry in dir_entries.flatten() {
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        let ext = path
            .extension()
            .and_then(|s| s.to_str())
            .map(|s| s.to_ascii_lowercase())
            .unwrap_or_default();

        if ext != "pak" && ext != "utoc" {
            continue;
        }

        if ext == "pak" {
            pak_files_scanned += 1;
        } else {
            utoc_files_scanned += 1;
        }

        // Read bounded tail/body chunks for very large containers as well as full TOCs.
        let file = fs::File::open(&path)
            .map_err(|e| format!("Failed opening {}: {e}", path.display()))?;
        let meta_len = file.metadata().map(|m| m.len()).unwrap_or(0);

        if ext == "utoc" || meta_len <= 32 * 1024 * 1024 {
            let mut buf = Vec::with_capacity(meta_len.min(32 * 1024 * 1024) as usize);
            let mut reader = file.take(32 * 1024 * 1024);
            if reader.read_to_end(&mut buf).is_ok() {
                for found in extract_creative_entries_from_bytes(&buf, build_label) {
                    dedup
                        .entry(found.asset_name.to_ascii_lowercase())
                        .or_insert(found);
                }
            }
        } else {
            // For multi-GB .pak files, UE stores the mount point + encrypted/unencrypted FPakEntry index at the tail.
            use std::io::{Seek, SeekFrom};
            let mut file = file;
            let tail_window = 16 * 1024 * 1024u64;
            let seek_pos = meta_len.saturating_sub(tail_window);
            if file.seek(SeekFrom::Start(seek_pos)).is_ok() {
                let mut buf = Vec::with_capacity(tail_window as usize);
                if file.take(tail_window).read_to_end(&mut buf).is_ok() {
                    for found in extract_creative_entries_from_bytes(&buf, build_label) {
                        dedup
                            .entry(found.asset_name.to_ascii_lowercase())
                            .or_insert(found);
                    }
                }
            }
        }
    }

    let entries: Vec<CreativeAssetEntry> = dedup.into_values().collect();
    Ok(CreativeCatalogManifest {
        build_label: build_label.to_string(),
        generated_at: Utc::now(),
        event_mode: creative_event_mode_for_version(build_label),
        pak_files_scanned,
        utoc_files_scanned,
        entries,
    })
}

pub fn write_creative_manifest_file(
    manifest: &CreativeCatalogManifest,
    output_dir: &Path,
) -> Result<std::path::PathBuf, String> {
    fs::create_dir_all(output_dir)
        .map_err(|e| format!("Failed creating manifest dir {}: {e}", output_dir.display()))?;
    let safe_build = manifest
        .build_label
        .trim()
        .replace(['/', '\\', ':', '*', '?', '"', '<', '>', '|', ' '], "_");
    let out_path = output_dir.join(format!("creative_manifest_{safe_build}.json"));
    let json = serde_json::to_string_pretty(manifest)
        .map_err(|e| format!("Failed serializing creative manifest: {e}"))?;
    fs::write(&out_path, json)
        .map_err(|e| format!("Failed writing {}: {e}", out_path.display()))?;
    Ok(out_path)
}

#[cfg(test)]
pub fn serialize_actors_msgpack(actors: &[SerializedActor]) -> Result<Vec<u8>, String> {
    rmp_serde::to_vec_named(actors).map_err(|e| format!("Msgpack serialization error: {e}"))
}

pub fn deserialize_actors_msgpack(bytes: &[u8]) -> Result<Vec<SerializedActor>, String> {
    rmp_serde::from_slice(bytes).map_err(|e| format!("Msgpack deserialization error: {e}"))
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SerializedActor {
    pub id: String,
    pub class_path: String,
    pub playground_fallback_class: String,
    pub transform: ActorTransform,
    #[serde(default)]
    pub properties: BTreeMap<String, String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ActorTransform {
    pub loc: [f64; 3],
    pub rot: [f64; 3],
    pub scale: [f64; 3],
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MinigameSettings {
    #[serde(default = "default_rounds")]
    pub rounds: u32,
    #[serde(default = "default_time_limit")]
    pub time_limit_sec: u32,
    #[serde(default = "default_true")]
    pub infinite_ammo: bool,
    #[serde(default = "default_true")]
    pub infinite_resources: bool,
    #[serde(default = "default_true")]
    pub allow_building: bool,
}

fn default_rounds() -> u32 { 3 }
fn default_time_limit() -> u32 { 600 }
fn default_true() -> bool { true }

impl Default for MinigameSettings {
    fn default() -> Self {
        Self {
            rounds: 3,
            time_limit_sec: 600,
            infinite_ammo: true,
            infinite_resources: true,
            allow_building: true,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct IslandBlueprint {
    pub mnemonic: String,
    pub title: String,
    pub tagline: String,
    pub creator_name: String,
    pub owner_account_id: String,
    pub min_cl: u64,
    #[serde(default = "default_base_map")]
    pub base_map: String,
    #[serde(default = "default_playground_anchor")]
    pub playground_fallback_anchor: [f32; 3],
    #[serde(default)]
    pub minigame_settings: MinigameSettings,
    pub actors: Vec<SerializedActor>,
    #[serde(default)]
    pub updated_at: DateTime<Utc>,
}

fn default_base_map() -> String { "Creative_NoApollo_Terrain".to_string() }
fn default_playground_anchor() -> [f32; 3] { [6500.0, -14200.0, 4800.0] }

pub fn ensure_default_offline_islands<P: AsRef<Path>>(dir: P) -> Result<Vec<IslandBlueprint>, String> {
    let path = dir.as_ref();
    if !path.exists() {
        fs::create_dir_all(path).map_err(|e| format!("Failed to create islands directory: {e}"))?;
    }

    let defaults = vec![
        IslandBlueprint {
            mnemonic: "1111-1111-1111".to_string(),
            title: "1v1 Build Reset Arena".to_string(),
            tagline: "Instant build resets, pump shotguns & competitive floor platforms".to_string(),
            creator_name: "Project R".to_string(),
            owner_account_id: "system".to_string(),
            min_cl: 4218037,
            base_map: "Creative_NoApollo_Terrain".to_string(),
            playground_fallback_anchor: [6500.0, -14200.0, 4800.0],
            minigame_settings: MinigameSettings::default(),
            actors: vec![
                SerializedActor {
                    id: "spawn_1".to_string(),
                    class_path: "/Game/Creative/Devices/CP_Device_PlayerSpawn.CP_Device_PlayerSpawn_C".to_string(),
                    playground_fallback_class: "Athena_PlayerStart_C".to_string(),
                    transform: ActorTransform { loc: [0.0, -500.0, 0.0], rot: [0.0, 0.0, 0.0], scale: [1.0, 1.0, 1.0] },
                    properties: BTreeMap::from([("TeamIndex".to_string(), "1".to_string())]),
                },
                SerializedActor {
                    id: "spawn_2".to_string(),
                    class_path: "/Game/Creative/Devices/CP_Device_PlayerSpawn.CP_Device_PlayerSpawn_C".to_string(),
                    playground_fallback_class: "Athena_PlayerStart_C".to_string(),
                    transform: ActorTransform { loc: [0.0, 500.0, 0.0], rot: [0.0, 180.0, 0.0], scale: [1.0, 1.0, 1.0] },
                    properties: BTreeMap::from([("TeamIndex".to_string(), "2".to_string())]),
                },
            ],
            updated_at: Utc::now(),
        },
        IslandBlueprint {
            mnemonic: "2222-2222-2222".to_string(),
            title: "Tilted Zone Wars".to_string(),
            tagline: "Moving storms, randomized loadouts & 16 player spawn boxes".to_string(),
            creator_name: "Project R".to_string(),
            owner_account_id: "system".to_string(),
            min_cl: 4218037,
            base_map: "Creative_NoApollo_Terrain".to_string(),
            playground_fallback_anchor: [24500.0, -28000.0, 3600.0],
            minigame_settings: MinigameSettings::default(),
            actors: vec![
                SerializedActor {
                    id: "zonewars_storm".to_string(),
                    class_path: "/Game/Creative/Devices/CP_Device_BasicStormController.CP_Device_BasicStormController_C".to_string(),
                    playground_fallback_class: "FortSafeZoneIndicator_C".to_string(),
                    transform: ActorTransform { loc: [0.0, 0.0, 0.0], rot: [0.0, 0.0, 0.0], scale: [1.0, 1.0, 1.0] },
                    properties: BTreeMap::from([("Radius".to_string(), "5000".to_string())]),
                },
            ],
            updated_at: Utc::now(),
        },
        IslandBlueprint {
            mnemonic: "3333-3333-3333".to_string(),
            title: "Competitive Box Fight 2v2".to_string(),
            tagline: "Enclosed metal arena with instant shotgun grant & round timer".to_string(),
            creator_name: "Project R".to_string(),
            owner_account_id: "system".to_string(),
            min_cl: 4218037,
            base_map: "Creative_NoApollo_Terrain".to_string(),
            playground_fallback_anchor: [4200.0, 8500.0, 3400.0],
            minigame_settings: MinigameSettings::default(),
            actors: vec![
                SerializedActor {
                    id: "box_barrier".to_string(),
                    class_path: "/Game/Creative/Devices/CP_Device_Barrier.CP_Device_Barrier_C".to_string(),
                    playground_fallback_class: "PBWA_M1_WallSolid_C".to_string(),
                    transform: ActorTransform { loc: [0.0, 0.0, 0.0], rot: [0.0, 0.0, 0.0], scale: [1.0, 1.0, 1.0] },
                    properties: BTreeMap::from([("TimeBeforeInvisible".to_string(), "3.0".to_string())]),
                },
            ],
            updated_at: Utc::now(),
        },
        IslandBlueprint {
            mnemonic: "4444-4444-4444".to_string(),
            title: "Warmup Aim & Edit Course".to_string(),
            tagline: "Sequential edits, target dummies & timer gate for peak mechanics".to_string(),
            creator_name: "Project R".to_string(),
            owner_account_id: "system".to_string(),
            min_cl: 4218037,
            base_map: "Creative_NoApollo_Terrain".to_string(),
            playground_fallback_anchor: [-145000.0, -145000.0, 3500.0],
            minigame_settings: MinigameSettings::default(),
            actors: vec![
                SerializedActor {
                    id: "aim_timer".to_string(),
                    class_path: "/Game/Creative/Devices/CP_Device_Timer.CP_Device_Timer_C".to_string(),
                    playground_fallback_class: "Athena_Prop_Target_C".to_string(),
                    transform: ActorTransform { loc: [0.0, 0.0, 0.0], rot: [0.0, 0.0, 0.0], scale: [1.0, 1.0, 1.0] },
                    properties: BTreeMap::from([("Duration".to_string(), "60".to_string())]),
                },
            ],
            updated_at: Utc::now(),
        },
    ];

    let mut loaded = Vec::new();
    for bp in defaults {
        let file_path = path.join(format!("{}.json", bp.mnemonic));
        if !file_path.exists() {
            if let Ok(json) = serde_json::to_string_pretty(&bp) {
                let _ = fs::write(&file_path, json);
            }
        }
        if file_path.exists() {
            if let Ok(content) = fs::read_to_string(&file_path) {
                if let Ok(parsed) = serde_json::from_str::<IslandBlueprint>(&content) {
                    loaded.push(parsed);
                }
            }
        }
    }

    // Also scan any other json files in dir
    if let Ok(entries) = fs::read_dir(path) {
        for entry in entries.flatten() {
            let p = entry.path();
            if p.extension().map_or(false, |ext| ext.eq_ignore_ascii_case("json")) {
                if let Ok(content) = fs::read_to_string(&p) {
                    if let Ok(parsed) = serde_json::from_str::<IslandBlueprint>(&content) {
                        if !loaded.iter().any(|b| b.mnemonic == parsed.mnemonic) {
                            loaded.push(parsed);
                        }
                    }
                }
            }
        }
    }

    Ok(loaded)
}

mod tests {
    use super::*;

    #[test]
    fn event_mode_matches_all_creative_eras() {
        assert!(!supports_creative_v1("OT6.5"));
        assert!(!supports_creative_v1("5.41"));
        assert_eq!(creative_event_mode_for_version("6.31"), CreativeEventMode::None);

        assert!(supports_creative_v1("7.00"));
        assert_eq!(creative_event_mode_for_version("7.40"), CreativeEventMode::Channels);
        assert_eq!(creative_event_mode_for_version("12.61"), CreativeEventMode::Channels);
        assert_eq!(creative_event_mode_for_version("21.50"), CreativeEventMode::Channels);

        assert_eq!(creative_event_mode_for_version("22.00"), CreativeEventMode::DirectBinding);
        assert_eq!(creative_event_mode_for_version("29.40"), CreativeEventMode::DirectBinding);
        assert_eq!(creative_event_mode_for_version("44.10"), CreativeEventMode::DirectBinding);
    }

    #[test]
    fn zstd_blob_and_island_codes_round_trip() {
        let code = generate_island_code("carmiela", 1);
        assert!(is_valid_island_code(&code));
        assert_eq!(
            normalize_island_code(&code.replace('-', "")),
            Some(code.clone())
        );
        assert!(normalize_island_code("1234").is_none());

        let mut slot = CreativeIslandSlot::default_for_slot("carmiela", 2, "44.10");
        let payload = CreativeIslandActorsPayload {
            schema_version: 1,
            current_memory: 1550,
            max_memory: CREATIVE_MAX_MEMORY,
            actors: vec![CreativePlacedActor {
                actor_id: "pad_01".to_string(),
                asset_name: "CP_Device_PlayerSpawn".to_string(),
                class_path: "/Game/Creative/Devices/CP_Device_PlayerSpawn.CP_Device_PlayerSpawn_C".to_string(),
                category: CreativeAssetCategory::Device,
                location: [100.0, 200.0, 50.0],
                rotation: [0.0, 90.0, 0.0],
                scale: [1.0, 1.0, 1.0],
                memory_cost: 350,
                property_overrides: BTreeMap::from([("TeamIndex".to_string(), "1".to_string())]),
                channel_bindings: vec![CreativeChannelBinding {
                    event_name: "OnPlayerSpawned".to_string(),
                    channel: 12,
                    direction: "transmit".to_string(),
                    target_function: String::new(),
                }],
                direct_bindings: vec![],
            }],
        };

        slot.encode_actors_payload(&payload).expect("compress blob");
        let decoded = slot.decode_actors_payload().expect("decompress blob");
        assert_eq!(decoded.current_memory, 1550);
        assert_eq!(decoded.actors.len(), 1);
        assert_eq!(decoded.actors[0].property_overrides.get("TeamIndex"), Some(&"1".to_string()));
    }

    #[test]
    fn scans_pak_and_utoc_and_filters_incompatible_assets() {
        let dir = std::env::temp_dir().join(format!("projectr_creative_scan_{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();

        fs::write(
            dir.join("pakchunk0-WindowsClient.pak"),
            b"\x00\x01/Game/Creative/Playsets/Prefabs/PID_Tilted_ClockTower.PID_Tilted_ClockTower\x00/Game/Creative/Devices/CP_Device_Trigger.CP_Device_Trigger_C\x00",
        )
        .unwrap();
        fs::write(
            dir.join("global.utoc"),
            b"\x2d\x3d\x3d\x2d/Game/Creative/Playsets/Galleries/PG_Obstacle_Course_01.PG_Obstacle_Course_01\x00/Game/Creative/Maps/Creative_Island_Meadow.Creative_Island_Meadow\x00",
        )
        .unwrap();

        let manifest = scan_creative_assets_in_pak_dir(&dir, "14.60").unwrap();
        assert_eq!(manifest.pak_files_scanned, 1);
        assert_eq!(manifest.utoc_files_scanned, 1);
        assert_eq!(manifest.event_mode, CreativeEventMode::Channels);
        assert!(manifest.contains_asset("PID_Tilted_ClockTower"));
        assert!(manifest.contains_asset("PG_Obstacle_Course_01"));
        assert!(manifest.contains_asset("CP_Device_Trigger"));
        assert!(manifest.contains_asset("Creative_Island_Meadow"));

        let payload = CreativeIslandActorsPayload {
            schema_version: 1,
            current_memory: 2000,
            max_memory: CREATIVE_MAX_MEMORY,
            actors: vec![
                CreativePlacedActor {
                    actor_id: "a1".to_string(),
                    asset_name: "CP_Device_Trigger".to_string(),
                    class_path: "/Game/Creative/Devices/CP_Device_Trigger.CP_Device_Trigger_C".to_string(),
                    category: CreativeAssetCategory::Device,
                    location: [0.0, 0.0, 0.0],
                    rotation: [0.0, 0.0, 0.0],
                    scale: [1.0, 1.0, 1.0],
                    memory_cost: 350,
                    property_overrides: BTreeMap::new(),
                    channel_bindings: vec![],
                    direct_bindings: vec![],
                },
                CreativePlacedActor {
                    actor_id: "a2".to_string(),
                    asset_name: "PID_Ch5_MegaCity_Tower".to_string(),
                    class_path: "/Game/Creative/Playsets/Prefabs/PID_Ch5_MegaCity_Tower.PID_Ch5_MegaCity_Tower".to_string(),
                    category: CreativeAssetCategory::PlaysetPrefab,
                    location: [500.0, 0.0, 0.0],
                    rotation: [0.0, 0.0, 0.0],
                    scale: [1.0, 1.0, 1.0],
                    memory_cost: 1200,
                    property_overrides: BTreeMap::new(),
                    channel_bindings: vec![],
                    direct_bindings: vec![],
                },
            ],
        };

        let (filtered, substituted, dropped) = filter_or_substitute_actors(&payload, &manifest);
        assert_eq!(substituted, 1);
        assert_eq!(dropped, 0);
        assert_eq!(filtered.actors[1].asset_name, "PID_Tilted_ClockTower");

        let _ = fs::remove_dir_all(&dir);
    }
}
