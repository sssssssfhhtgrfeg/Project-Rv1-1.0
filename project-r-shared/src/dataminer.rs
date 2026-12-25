use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::fs;
use std::path::Path;

pub const PROJECTR_V3_VERSION: &str = "3.0.0";

/// Validates and normalizes a 32-byte AES key (64 hex characters, optional 0x prefix).
pub fn normalize_aes_key(raw: &str) -> Result<String, String> {
    let clean = raw.trim();
    let stripped = if clean.starts_with("0x") || clean.starts_with("0X") {
        &clean[2..]
    } else {
        clean
    };
    if stripped.len() != 64 {
        return Err(format!(
            "AES key must be exactly 32 bytes (64 hex characters), got {} chars",
            stripped.len()
        ));
    }
    if !stripped.chars().all(|c| c.is_ascii_hexdigit()) {
        return Err("AES key contains invalid non-hexadecimal characters".to_string());
    }
    Ok(stripped.to_ascii_uppercase())
}

pub fn is_valid_32byte_hex(raw: &str) -> bool {
    normalize_aes_key(raw).is_ok()
}

/// Dynamic keyring containing the main season key plus per-container Pak GUID keys.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AesKeyring {
    pub main_key: String,
    #[serde(default)]
    pub dynamic_keys: BTreeMap<String, String>,
    #[serde(default = "Utc::now")]
    pub updated_at: DateTime<Utc>,
}

impl Default for AesKeyring {
    fn default() -> Self {
        Self {
            main_key: "0000000000000000000000000000000000000000000000000000000000000000".to_string(),
            dynamic_keys: BTreeMap::new(),
            updated_at: Utc::now(),
        }
    }
}

impl AesKeyring {
    pub fn new(main_key: &str) -> Result<Self, String> {
        let normalized = normalize_aes_key(main_key)?;
        Ok(Self {
            main_key: normalized,
            dynamic_keys: BTreeMap::new(),
            updated_at: Utc::now(),
        })
    }

    pub fn insert_dynamic_key(&mut self, guid: &str, key: &str) -> Result<(), String> {
        let clean_guid = guid.trim().to_ascii_uppercase();
        let normalized_key = normalize_aes_key(key)?;
        self.dynamic_keys.insert(clean_guid, normalized_key);
        self.updated_at = Utc::now();
        Ok(())
    }

    pub fn get_key_for_guid(&self, guid: &str) -> Option<&str> {
        let clean = guid.trim().to_ascii_uppercase();
        self.dynamic_keys.get(&clean).map(|s| s.as_str()).or(Some(&self.main_key))
    }

    pub fn load_from_file<P: AsRef<Path>>(path: P) -> Result<Self, String> {
        let p = path.as_ref();
        if !p.exists() {
            return Ok(Self::default());
        }
        let content = fs::read_to_string(p)
            .map_err(|e| format!("Failed to read {}: {e}", p.display()))?;
        serde_json::from_str(&content)
            .map_err(|e| format!("Corrupt keyring JSON in {}: {e}", p.display()))
    }

    pub fn save_to_file<P: AsRef<Path>>(&self, path: P) -> Result<(), String> {
        let p = path.as_ref();
        if let Some(parent) = p.parent() {
            fs::create_dir_all(parent)
                .map_err(|e| format!("Failed to create {}: {e}", parent.display()))?;
        }
        let json = serde_json::to_string_pretty(self)
            .map_err(|e| format!("Keyring serialization failed: {e}"))?;
        fs::write(p, json)
            .map_err(|e| format!("Failed writing keyring {}: {e}", p.display()))
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AssetCategory {
    Outfit,
    BackBling,
    Pickaxe,
    Glider,
    Emote,
    Wrap,
    SparkInstrument,
    Kicks,
    Weapon,
    AbilityItem,
    CreativePlayset,
    Other,
}

impl AssetCategory {
    pub fn from_id_or_path(id_or_path: &str) -> Self {
        let s = id_or_path.to_ascii_lowercase();
        if s.contains("cid_") || s.contains("athenacharacter") {
            Self::Outfit
        } else if s.contains("bid_") || s.contains("athenabackpack") {
            Self::BackBling
        } else if s.contains("pickaxe_") {
            Self::Pickaxe
        } else if s.contains("glider_") {
            Self::Glider
        } else if s.contains("eid_") || s.contains("athenadance") || s.contains("athenaconsumableemote") {
            Self::Emote
        } else if s.contains("wrap_") {
            Self::Wrap
        } else if s.contains("sparks_") || s.contains("instrument") {
            Self::SparkInstrument
        } else if s.contains("jolly_") || s.contains("cosmeticshoes") {
            Self::Kicks
        } else if s.contains("wid_") || s.contains("fortweaponitemdefinition") {
            Self::Weapon
        } else if s.contains("agid_") || s.contains("gameplayability") {
            Self::AbilityItem
        } else if s.contains("fortplayset") || s.contains("pid_") || s.contains("pg_") {
            Self::CreativePlayset
        } else {
            Self::Other
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Outfit => "Outfit",
            Self::BackBling => "Back Bling",
            Self::Pickaxe => "Harvesting Tool",
            Self::Glider => "Glider",
            Self::Emote => "Emote",
            Self::Wrap => "Wrap",
            Self::SparkInstrument => "Instrument",
            Self::Kicks => "Kicks",
            Self::Weapon => "Weapon",
            Self::AbilityItem => "Gameplay Ability",
            Self::CreativePlayset => "Creative Playset",
            Self::Other => "Other Asset",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DataminedAssetEntry {
    pub id: String,
    pub name: String,
    pub category: AssetCategory,
    pub rarity: String,
    pub class_path: String,
    pub container_name: String,
    pub is_encrypted: bool,
    #[serde(default)]
    pub pak_guid: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NewSeasonDiff {
    pub version: String,
    pub generated_at: DateTime<Utc>,
    pub hardware_profile: String,
    pub scan_duration_ms: u64,
    pub total_indexed: usize,
    pub locked_containers_count: usize,
    pub added_cosmetics: Vec<DataminedAssetEntry>,
    pub added_weapons: Vec<DataminedAssetEntry>,
    pub added_events: Vec<String>,
}

impl Default for NewSeasonDiff {
    fn default() -> Self {
        Self {
            version: PROJECTR_V3_VERSION.to_string(),
            generated_at: Utc::now(),
            hardware_profile: "auto_detected".to_string(),
            scan_duration_ms: 0,
            total_indexed: 0,
            locked_containers_count: 0,
            added_cosmetics: Vec::new(),
            added_weapons: Vec::new(),
            added_events: Vec::new(),
        }
    }
}

impl NewSeasonDiff {
    pub fn to_markdown_summary(&self) -> String {
        let mut md = String::new();
        md.push_str(&format!(
            "# 🔍 Project R V3.0.0 — Datamined Season Diff\n\n**Generated:** {} UTC\n**Hardware Profile:** {}\n**Scan Duration:** {} ms\n**Total Assets Indexed:** {}\n**Locked Containers:** {}\n\n",
            self.generated_at.format("%Y-%m-%d %H:%M:%S"),
            self.hardware_profile,
            self.scan_duration_ms,
            self.total_indexed,
            self.locked_containers_count
        ));

        md.push_str(&format!("## 🎭 New Cosmetics Discovered ({})\n\n", self.added_cosmetics.len()));
        if self.added_cosmetics.is_empty() {
            md.push_str("*No new cosmetics discovered compared to baseline.*\n\n");
        } else {
            md.push_str("| Category | Name | ID | Rarity | Encrypted |\n| :--- | :--- | :--- | :--- | :--- |\n");
            for c in &self.added_cosmetics {
                md.push_str(&format!(
                    "| {} | {} | `{}` | {} | {} |\n",
                    c.category.as_str(),
                    c.name,
                    c.id,
                    c.rarity,
                    if c.is_encrypted { "🔒 Yes" } else { "🔓 Decrypted" }
                ));
            }
            md.push('\n');
        }

        md.push_str(&format!("## ⚔️ New Weapons & Gameplay Items ({})\n\n", self.added_weapons.len()));
        if self.added_weapons.is_empty() {
            md.push_str("*No new weapons discovered compared to baseline.*\n\n");
        } else {
            md.push_str("| Name | ID | Rarity | Class Path |\n| :--- | :--- | :--- | :--- |\n");
            for w in &self.added_weapons {
                md.push_str(&format!("| {} | `{}` | {} | `{}` |\n", w.name, w.id, w.rarity, w.class_path));
            }
            md.push('\n');
        }

        md.push_str(&format!("## 📅 Discovered Calendar & Event Flags ({})\n\n", self.added_events.len()));
        for ev in &self.added_events {
            md.push_str(&format!("- `{ev}`\n"));
        }
        md
    }

    pub fn to_csv_summary(&self) -> String {
        let mut csv = String::from("id,name,category,rarity,is_encrypted,container,class_path\n");
        for item in self.added_cosmetics.iter().chain(self.added_weapons.iter()) {
            csv.push_str(&format!(
                "\"{}\",\"{}\",\"{}\",\"{}\",{},\"{}\",\"{}\"\n",
                item.id.replace('"', "\"\""),
                item.name.replace('"', "\"\""),
                item.category.as_str(),
                item.rarity,
                item.is_encrypted,
                item.container_name.replace('"', "\"\""),
                item.class_path.replace('"', "\"\"")
            ));
        }
        csv
    }
}

/// Dynamic overrides for timeline and calendar events.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CalendarEventState {
    pub event_name: String,
    pub active: bool,
    #[serde(default)]
    pub active_since: Option<DateTime<Utc>>,
    #[serde(default)]
    pub active_until: Option<DateTime<Utc>>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct TimelineOverrides {
    #[serde(default)]
    pub events: BTreeMap<String, CalendarEventState>,
    #[serde(default)]
    pub active_playlist_override: Option<String>,
}

impl TimelineOverrides {
    pub fn load_from_file<P: AsRef<Path>>(path: P) -> Result<Self, String> {
        let p = path.as_ref();
        if !p.exists() {
            return Ok(Self::default());
        }
        let content = fs::read_to_string(p)
            .map_err(|e| format!("Failed to read {}: {e}", p.display()))?;
        serde_json::from_str(&content)
            .map_err(|e| format!("Corrupt timeline overrides in {}: {e}", p.display()))
    }

    pub fn save_to_file<P: AsRef<Path>>(&self, path: P) -> Result<(), String> {
        let p = path.as_ref();
        if let Some(parent) = p.parent() {
            fs::create_dir_all(parent)
                .map_err(|e| format!("Failed to create {}: {e}", parent.display()))?;
        }
        let json = serde_json::to_string_pretty(self)
            .map_err(|e| format!("Serialization failed: {e}"))?;
        fs::write(p, json)
            .map_err(|e| format!("Failed writing {}: {e}", p.display()))
    }
}

/// Adaptive hardware tier for `.pak`/`.utoc` scanning.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum HardwareTier {
    LowSpecStream,
    MidRangeParallel,
    WorkstationMmap,
}

impl HardwareTier {
    pub fn detect() -> Self {
        let cores = std::thread::available_parallelism()
            .map(|n| n.get())
            .unwrap_or(2);
        if cores >= 16 {
            Self::WorkstationMmap
        } else if cores >= 4 {
            Self::MidRangeParallel
        } else {
            Self::LowSpecStream
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::LowSpecStream => "Low-Spec (Bounded 256MB Chunked Streaming)",
            Self::MidRangeParallel => "Mid-Range (Parallel Container Rayon Indexing)",
            Self::WorkstationMmap => "Workstation (High-Throughput Parallel Memory-Mapped)",
        }
    }
}
