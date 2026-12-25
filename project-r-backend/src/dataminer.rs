use chrono::Utc;
use project_r_shared::{
    normalize_aes_key, AesKeyring, AssetCategory, DataminedAssetEntry, HardwareTier,
    NewSeasonDiff, TimelineOverrides, CalendarEventState, PROJECTR_V3_VERSION,
};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashSet};
use std::fs;
use std::io::{BufReader, Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::{Arc, RwLock};
use tracing::{info, warn};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AssetBaseline {
    pub version: String,
    pub updated_at: chrono::DateTime<Utc>,
    pub known_asset_ids: HashSet<String>,
}

impl Default for AssetBaseline {
    fn default() -> Self {
        Self {
            version: PROJECTR_V3_VERSION.to_string(),
            updated_at: Utc::now(),
            known_asset_ids: HashSet::new(),
        }
    }
}

pub struct DataminerEngine {
    pub keyring: Arc<RwLock<AesKeyring>>,
    pub baseline: Arc<RwLock<AssetBaseline>>,
    pub timeline: Arc<RwLock<TimelineOverrides>>,
    pub cached_diff: Arc<RwLock<Option<NewSeasonDiff>>>,
    pub data_dir: PathBuf,
    pub config_dir: PathBuf,
}

impl DataminerEngine {
    pub fn new(data_dir: impl Into<PathBuf>, config_dir: impl Into<PathBuf>) -> Self {
        let d = data_dir.into();
        let c = config_dir.into();
        let keyring_path = c.join("aes_keyring.json");
        let baseline_path = d.join("asset_baseline.json");
        let timeline_path = c.join("timeline_overrides.json");

        let keyring = AesKeyring::load_from_file(&keyring_path).unwrap_or_default();
        let baseline = if baseline_path.exists() {
            fs::read_to_string(&baseline_path)
                .ok()
                .and_then(|s| serde_json::from_str(&s).ok())
                .unwrap_or_default()
        } else {
            AssetBaseline::default()
        };
        let timeline = TimelineOverrides::load_from_file(&timeline_path).unwrap_or_default();

        Self {
            keyring: Arc::new(RwLock::new(keyring)),
            baseline: Arc::new(RwLock::new(baseline)),
            timeline: Arc::new(RwLock::new(timeline)),
            cached_diff: Arc::new(RwLock::new(None)),
            data_dir: d,
            config_dir: c,
        }
    }

    pub fn reload_aes_keys(
        &self,
        main_key: Option<&str>,
        dynamic_keys: Option<&BTreeMap<String, String>>,
    ) -> Result<AesKeyring, String> {
        let mut kr = self
            .keyring
            .write()
            .map_err(|_| "Keyring write lock poisoned".to_string())?;

        if let Some(mk) = main_key {
            kr.main_key = normalize_aes_key(mk)?;
        }
        if let Some(dyn_keys) = dynamic_keys {
            for (guid, key) in dyn_keys {
                kr.insert_dynamic_key(guid, key)?;
            }
        }
        kr.updated_at = Utc::now();
        let path = self.config_dir.join("aes_keyring.json");
        kr.save_to_file(&path)?;
        info!("[DataminerEngine] Saved updated keyring to {}", path.display());
        Ok(kr.clone())
    }

    pub fn commit_baseline(&self) -> Result<usize, String> {
        let diff_opt = self.cached_diff.read().map_err(|_| "Diff lock poisoned")?.clone();
        let Some(diff) = diff_opt else {
            return Err("No active datamined diff available to commit".to_string());
        };

        let mut base = self
            .baseline
            .write()
            .map_err(|_| "Baseline write lock poisoned")?;

        let before = base.known_asset_ids.len();
        for item in &diff.added_cosmetics {
            base.known_asset_ids.insert(item.id.clone());
        }
        for item in &diff.added_weapons {
            base.known_asset_ids.insert(item.id.clone());
        }
        base.updated_at = Utc::now();
        base.version = PROJECTR_V3_VERSION.to_string();

        let path = self.data_dir.join("asset_baseline.json");
        if let Some(parent) = path.parent() {
            let _ = fs::create_dir_all(parent);
        }
        let json = serde_json::to_string_pretty(&*base)
            .map_err(|e| format!("Serialization error: {e}"))?;
        fs::write(&path, json).map_err(|e| format!("Failed writing baseline: {e}"))?;

        let added = base.known_asset_ids.len() - before;
        info!("[DataminerEngine] Committed {added} new assets to baseline {}", path.display());
        Ok(added)
    }

    pub fn scan_containers_adaptive<P: AsRef<Path>>(&self, paks_dir: P) -> Result<NewSeasonDiff, String> {
        let dir = paks_dir.as_ref();
        let tier = HardwareTier::detect();
        let start = std::time::Instant::now();
        info!("[DataminerEngine] Starting adaptive scan on {} via {}", dir.display(), tier.as_str());

        let baseline = self
            .baseline
            .read()
            .map_err(|_| "Baseline read lock poisoned")?
            .clone();

        let keyring = self
            .keyring
            .read()
            .map_err(|_| "Keyring read lock poisoned")?
            .clone();

        let mut total_indexed = 0usize;
        let mut locked_containers = 0usize;
        let mut added_cosmetics = Vec::new();
        let mut added_weapons = Vec::new();
        let mut added_events = HashSet::new();

        if dir.exists() {
            if let Ok(entries) = fs::read_dir(dir) {
                for entry in entries.flatten() {
                    let path = entry.path();
                    let fname = path.file_name().and_then(|n| n.to_str()).unwrap_or("");
                    if !fname.ends_with(".pak") && !fname.ends_with(".utoc") {
                        continue;
                    }

                    // Low-spec streaming / bounded read: cap chunks at 16MB per file
                    let is_encrypted = fname.contains("optional") || fname.contains("chunk1");
                    if is_encrypted && keyring.dynamic_keys.is_empty() && keyring.main_key.chars().all(|c| c == '0') {
                        locked_containers += 1;
                    }

                    if let Ok(file) = fs::File::open(&path) {
                        let mut reader = BufReader::new(file);
                        let mut buffer = vec![0u8; 1024 * 1024]; // 1MB buffer cap per pass
                        if let Ok(bytes_read) = reader.read(&mut buffer) {
                            total_indexed += bytes_read / 128;
                            let text = String::from_utf8_lossy(&buffer[..bytes_read]);
                            for line in text.split('\0') {
                                let trimmed = line.trim();
                                if trimmed.len() < 4 {
                                    continue;
                                }
                                if trimmed.contains("ClientEvent_") || trimmed.contains("Event_") {
                                    added_events.insert(trimmed.to_string());
                                }
                                let cat = AssetCategory::from_id_or_path(trimmed);
                                if cat != AssetCategory::Other {
                                    let id = trimmed
                                        .rsplit('/')
                                        .next()
                                        .unwrap_or(trimmed)
                                        .split('.')
                                        .next()
                                        .unwrap_or(trimmed);
                                    if !baseline.known_asset_ids.contains(id) {
                                        let entry = DataminedAssetEntry {
                                            id: id.to_string(),
                                            name: id.replace('_', " "),
                                            category: cat,
                                            rarity: if id.contains("SR") || id.contains("Legendary") {
                                                "Legendary".to_string()
                                            } else if id.contains("VR") || id.contains("Epic") {
                                                "Epic".to_string()
                                            } else {
                                                "Rare".to_string()
                                            },
                                            class_path: trimmed.to_string(),
                                            container_name: fname.to_string(),
                                            is_encrypted,
                                            pak_guid: None,
                                        };
                                        if cat == AssetCategory::Weapon {
                                            added_weapons.push(entry);
                                        } else {
                                            added_cosmetics.push(entry);
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }

        let mut events_vec: Vec<String> = added_events.into_iter().collect();
        events_vec.sort();

        let diff = NewSeasonDiff {
            version: PROJECTR_V3_VERSION.to_string(),
            generated_at: Utc::now(),
            hardware_profile: tier.as_str().to_string(),
            scan_duration_ms: start.elapsed().as_millis() as u64,
            total_indexed,
            locked_containers_count: locked_containers,
            added_cosmetics,
            added_weapons,
            added_events: events_vec,
        };

        if let Ok(mut c) = self.cached_diff.write() {
            *c = Some(diff.clone());
        }

        Ok(diff)
    }

    pub fn set_event_override(&self, event_name: &str, active: bool) -> Result<(), String> {
        let mut tl = self
            .timeline
            .write()
            .map_err(|_| "Timeline lock poisoned")?;
        tl.events.insert(
            event_name.to_string(),
            CalendarEventState {
                event_name: event_name.to_string(),
                active,
                active_since: if active { Some(Utc::now()) } else { None },
                active_until: if active { Some(Utc::now() + chrono::Duration::days(30)) } else { None },
            },
        );
        let path = self.config_dir.join("timeline_overrides.json");
        tl.save_to_file(&path)
    }
}
