use dashmap::DashMap;
use project_r_shared::{
    generate_island_code, is_valid_island_code, normalize_island_code, AccountVault,
    AssetManifestEntry, CosmeticPreset, CreativeIslandSlot, ProgressionMode, ProjectRConfig,
    ShieldTelemetryEvent, ShopAiCatalog, CREATIVE_MAX_ISLAND_SLOTS,
};
use redb::{Database, ReadableTable, TableDefinition};
use std::fs;
use std::path::Path;
use std::sync::{Arc, Mutex};

const ACCOUNTS_TABLE: TableDefinition<&str, &str> = TableDefinition::new("accounts");
const SHOP_TABLE: TableDefinition<&str, &str> = TableDefinition::new("shop_ai");
const TELEMETRY_TABLE: TableDefinition<&str, &str> = TableDefinition::new("shield_telemetry");
const META_TABLE: TableDefinition<&str, &str> = TableDefinition::new("meta");
const CREATIVE_ISLANDS_TABLE: TableDefinition<&str, &str> = TableDefinition::new("creative_islands");
const CREATIVE_MNEMONICS_TABLE: TableDefinition<&str, &str> = TableDefinition::new("creative_mnemonics");
const ASSET_MANIFEST_TABLE: TableDefinition<&str, &str> = TableDefinition::new("asset_manifest");
const LOCKER_PRESETS_TABLE: TableDefinition<&str, &str> = TableDefinition::new("locker_presets");
const CURRENT_SCHEMA_VERSION: u32 = 4;

pub struct VaultStore {
    db: Database,
    write_lock: Mutex<()>,
    cache: DashMap<String, AccountVault>,
    config: ProjectRConfig,
    primary_account_id: String,
    primary_display_name: String,
}

pub fn resolve_isolated_db_path(config: &ProjectRConfig) -> std::path::PathBuf {
    let mode_lower = config.project.mode.to_ascii_lowercase();
    let is_online = mode_lower.contains("online") || mode_lower.contains("multiplayer");
    let configured = Path::new(&config.storage.database_file);
    let db_dir = Path::new(&config.storage.database_dir);

    if is_online {
        if configured
            .file_name()
            .and_then(|n| n.to_str())
            .is_some_and(|n| n.to_ascii_lowercase().contains("online"))
        {
            configured.to_path_buf()
        } else {
            db_dir.join("online_vault.redb")
        }
    } else if configured
        .file_name()
        .and_then(|n| n.to_str())
        .is_some_and(|n| n.to_ascii_lowercase().contains("online"))
    {
        db_dir.join("offline_vault.redb")
    } else {
        configured.to_path_buf()
    }
}

fn backup_database_file(db_path: &Path) -> Result<Option<std::path::PathBuf>, String> {
    if !db_path.exists() {
        return Ok(None);
    }
    let backup_path = db_path.with_extension("redb.bak");
    fs::copy(db_path, &backup_path).map_err(|e| {
        format!(
            "Failed to create pre-migration backup {}: {e}",
            backup_path.display()
        )
    })?;
    Ok(Some(backup_path))
}

impl VaultStore {
    pub fn open(config: &ProjectRConfig) -> Result<Arc<Self>, String> {
        let db_dir = Path::new(&config.storage.database_dir);
        fs::create_dir_all(db_dir)
            .map_err(|e| format!("Failed to create {}: {e}", db_dir.display()))?;

        let db_path = resolve_isolated_db_path(config);
        let existed = db_path.exists();
        if existed {
            // Always take a clean backup snapshot before opening for potential schema migration.
            let _ = backup_database_file(&db_path)?;
        }

        let db = Database::create(&db_path)
            .map_err(|e| format!("Failed to open redb {}: {e}", db_path.display()))?;

        // Ensure all tables exist and run versioned schema migration atomically.
        let write_txn = db
            .begin_write()
            .map_err(|e| format!("redb begin_write failed: {e}"))?;
        {
            let _ = write_txn
                .open_table(ACCOUNTS_TABLE)
                .map_err(|e| format!("Failed to init accounts table: {e}"))?;
            let _ = write_txn
                .open_table(SHOP_TABLE)
                .map_err(|e| format!("Failed to init shop_ai table: {e}"))?;
            let _ = write_txn
                .open_table(TELEMETRY_TABLE)
                .map_err(|e| format!("Failed to init shield_telemetry table: {e}"))?;
            let _ = write_txn
                .open_table(CREATIVE_ISLANDS_TABLE)
                .map_err(|e| format!("Failed to init creative_islands table: {e}"))?;
            let _ = write_txn
                .open_table(CREATIVE_MNEMONICS_TABLE)
                .map_err(|e| format!("Failed to init creative_mnemonics table: {e}"))?;
            let _ = write_txn
                .open_table(ASSET_MANIFEST_TABLE)
                .map_err(|e| format!("Failed to init asset_manifest table: {e}"))?;
            let _ = write_txn
                .open_table(LOCKER_PRESETS_TABLE)
                .map_err(|e| format!("Failed to init locker_presets table: {e}"))?;
            let mut meta = write_txn
                .open_table(META_TABLE)
                .map_err(|e| format!("Failed to init meta table: {e}"))?;
            let stored_ver = meta
                .get("schema_version")
                .map_err(|e| format!("Failed to read schema_version: {e}"))?
                .and_then(|v| v.value().parse::<u32>().ok())
                .unwrap_or(0);
            if stored_ver < CURRENT_SCHEMA_VERSION {
                meta.insert("schema_version", CURRENT_SCHEMA_VERSION.to_string().as_str())
                    .map_err(|e| format!("Failed to write schema_version: {e}"))?;
                meta.insert("last_migrated_at", chrono::Utc::now().to_rfc3339().as_str())
                    .map_err(|e| format!("Failed to write last_migrated_at: {e}"))?;
            }
        }
        write_txn
            .commit()
            .map_err(|e| format!("redb commit failed: {e}"))?;

        // Resolve a fresh per-installation account identity. Existing vaults keep a
        // custom identity, while legacy developer defaults are always replaced.
        let mut primary_account_id = String::new();
        let mut primary_display_name = String::new();
        if let Ok(read_txn) = db.begin_read() {
            if let Ok(meta) = read_txn.open_table(META_TABLE) {
                primary_account_id = meta
                    .get("primary_account_id")
                    .ok()
                    .flatten()
                    .map(|v| v.value().to_string())
                    .unwrap_or_default();
                primary_display_name = meta
                    .get("primary_display_name")
                    .ok()
                    .flatten()
                    .map(|v| v.value().to_string())
                    .unwrap_or_default();
            }
            if primary_account_id.trim().is_empty() || primary_display_name.trim().is_empty() {
                let legacy = read_txn.open_table(ACCOUNTS_TABLE).ok().and_then(|accounts| {
                    accounts
                        .get("ProjectR_OfflineUser")
                        .ok()
                        .flatten()
                        .and_then(|raw| serde_json::from_str::<AccountVault>(raw.value()).ok())
                });
                let usable_legacy = legacy.filter(|v| {
                    let low = v.display_name.trim().to_ascii_lowercase();
                    let id = v.account_id.trim();
                    !id.is_empty()
                        && !matches!(id, "ProjectR_OfflineUser" | "ProjectR_Offline_Account" | "ProjectRUser" | "carmiela")
                        && !matches!(low.as_str(), "mcarmiela" | "[epic] mcarmiela" | "[epic] carmiela" | "carmiela" | "projectruser" | "projectr_dev" | "projectr_offlineuser")
                });
                if let Some(existing) = usable_legacy {
                    primary_account_id = existing.account_id;
                    primary_display_name = existing.display_name;
                } else {
                    let raw = uuid::Uuid::new_v4().simple().to_string().to_ascii_uppercase();
                    primary_account_id = format!("ProjectR_{}", &raw[..8]);
                    primary_display_name = format!("Player_{}", &raw[8..12]);
                }
            }
        }
        if primary_account_id.trim().is_empty() {
            let raw = uuid::Uuid::new_v4().simple().to_string().to_ascii_uppercase();
            primary_account_id = format!("ProjectR_{}", &raw[..8]);
        }
        if primary_display_name.trim().is_empty() {
            let raw = uuid::Uuid::new_v4().simple().to_string().to_ascii_uppercase();
            primary_display_name = format!("Player_{}", &raw[..4]);
        }

        let store = Arc::new(Self {
            db,
            write_lock: Mutex::new(()),
            cache: DashMap::new(),
            config: config.clone(),
            primary_account_id,
            primary_display_name,
        });
        let _ = store.set_meta("primary_account_id", &store.primary_account_id);
        let _ = store.set_meta("primary_display_name", &store.primary_display_name);

        // Startup migration backfill for earliest founder milestone timestamps
        let athena_milestone = chrono::DateTime::parse_from_rfc3339("2017-09-12T00:00:00Z").unwrap().with_timezone(&chrono::Utc);
        let common_core_milestone = chrono::DateTime::parse_from_rfc3339("2017-07-25T00:00:00Z").unwrap().with_timezone(&chrono::Utc);
        if let Ok(read_txn) = store.db.begin_read() {
            if let Ok(table) = read_txn.open_table(ACCOUNTS_TABLE) {
                let mut updates = Vec::new();
                if let Ok(iter) = table.iter() {
                    for item in iter {
                        if let Ok((k, v)) = item {
                            let account_id = k.value().to_string();
                            if let Ok(mut vault) = serde_json::from_str::<AccountVault>(v.value()) {
                                let mut changed = crate::exclusivity::sanitize_vault(&mut vault);
                                if let Some(athena) = vault.profiles.get_mut("athena") {
                                    if athena.created > athena_milestone {
                                        athena.created = athena_milestone;
                                        changed = true;
                                    }
                                }
                                if let Some(cc) = vault.profiles.get_mut("common_core") {
                                    if cc.created > common_core_milestone {
                                        cc.created = common_core_milestone;
                                        changed = true;
                                    }
                                }
                                if changed {
                                    if let Ok(json_str) = serde_json::to_string(&vault) {
                                        updates.push((account_id, json_str));
                                    }
                                }
                            }
                        }
                    }
                }
                drop(table);
                drop(read_txn);
                if !updates.is_empty() {
                    if let Ok(write_txn) = store.db.begin_write() {
                        {
                            if let Ok(mut table) = write_txn.open_table(ACCOUNTS_TABLE) {
                                for (acc_id, json_str) in updates {
                                    let _ = table.insert(acc_id.as_str(), json_str.as_str());
                                }
                            }
                        }
                        let _ = write_txn.commit();
                    }
                }
            }
        }

        // Pre-warm this installation's primary account if missing.
        let _ = store.get_or_create_account(&store.primary_account_id, &store.primary_display_name)?;

        if let Ok(blueprints) = project_r_shared::ensure_default_offline_islands("Islands/Offline") {
            for bp in blueprints {
                let slot = CreativeIslandSlot {
                    slot_index: 1,
                    island_code: bp.mnemonic.clone(),
                    title: bp.title.clone(),
                    description: bp.tagline.clone(),
                    template_id: bp.base_map.clone(),
                    min_build: "7.00".to_string(),
                    max_build: "44.10".to_string(),
                    settings_json: serde_json::json!({
                        "rounds": bp.minigame_settings.rounds,
                        "time_limit_seconds": bp.minigame_settings.time_limit_sec,
                        "infinite_ammo": bp.minigame_settings.infinite_ammo,
                        "infinite_resources": bp.minigame_settings.infinite_resources,
                        "allow_building": bp.minigame_settings.allow_building,
                    }),
                    actors_blob: project_r_shared::serialize_actors_msgpack(&bp.actors).unwrap_or_default(),
                    published: true,
                    deleted: false,
                    deleted_at: None,
                    updated_at: bp.updated_at,
                };
                let _ = store.save_creative_island(store.primary_account_id(), &slot);
            }
        }

        Ok(store)
    }

    pub fn primary_account_id(&self) -> &str {
        &self.primary_account_id
    }

    pub fn primary_display_name(&self) -> &str {
        &self.primary_display_name
    }

    #[allow(dead_code)]
    pub fn get_meta(&self, key: &str) -> Result<Option<String>, String> {
        let read_txn = self
            .db
            .begin_read()
            .map_err(|e| format!("redb begin_read failed: {e}"))?;
        let table = read_txn
            .open_table(META_TABLE)
            .map_err(|e| format!("redb open_table(meta) failed: {e}"))?;
        let val = table
            .get(key)
            .map_err(|e| format!("redb meta get failed: {e}"))?
            .map(|g| g.value().to_string());
        Ok(val)
    }

    #[allow(dead_code)]
    pub fn set_meta(&self, key: &str, value: &str) -> Result<(), String> {
        let _guard = self
            .write_lock
            .lock()
            .map_err(|_| "VaultStore write lock poisoned".to_string())?;
        let write_txn = self
            .db
            .begin_write()
            .map_err(|e| format!("redb begin_write failed: {e}"))?;
        {
            let mut table = write_txn
                .open_table(META_TABLE)
                .map_err(|e| format!("redb open_table(meta) failed: {e}"))?;
            table
                .insert(key, value)
                .map_err(|e| format!("redb meta insert failed: {e}"))?;
        }
        write_txn
            .commit()
            .map_err(|e| format!("redb commit failed: {e}"))?;
        Ok(())
    }

    fn read_account_unlocked(&self, account_id: &str) -> Result<Option<AccountVault>, String> {
        if let Some(cached) = self.cache.get(account_id) {
            return Ok(Some(cached.value().clone()));
        }
        let read_txn = self
            .db
            .begin_read()
            .map_err(|e| format!("redb begin_read failed: {e}"))?;
        let table = read_txn
            .open_table(ACCOUNTS_TABLE)
            .map_err(|e| format!("redb open_table failed: {e}"))?;

        if let Some(raw) = table
            .get(account_id)
            .map_err(|e| format!("redb get failed: {e}"))?
        {
            let mut vault: AccountVault = serde_json::from_str(raw.value())
                .map_err(|e| format!("Corrupt vault JSON for {account_id}: {e}"))?;
            let _ = crate::exclusivity::sanitize_vault(&mut vault);
            self.cache.insert(account_id.to_string(), vault.clone());
            return Ok(Some(vault));
        }
        Ok(None)
    }

    fn write_account_unlocked(&self, vault: &AccountVault) -> Result<(), String> {
        let json = serde_json::to_string(vault)
            .map_err(|e| format!("Failed to serialize vault: {e}"))?;
        let write_txn = self
            .db
            .begin_write()
            .map_err(|e| format!("redb begin_write failed: {e}"))?;
        {
            let mut table = write_txn
                .open_table(ACCOUNTS_TABLE)
                .map_err(|e| format!("redb open_table failed: {e}"))?;
            table
                .insert(vault.account_id.as_str(), json.as_str())
                .map_err(|e| format!("redb insert failed: {e}"))?;
        }
        write_txn
            .commit()
            .map_err(|e| format!("redb commit failed: {e}"))?;
        self.cache.insert(vault.account_id.clone(), vault.clone());
        Ok(())
    }

    pub fn get_account(&self, account_id: &str) -> Option<AccountVault> {
        if let Some(cached) = self.cache.get(account_id) {
            return Some(cached.value().clone());
        }
        self.read_account_unlocked(account_id).ok().flatten()
    }

    pub fn get_or_create_account(
        &self,
        account_id: &str,
        display_name: &str,
    ) -> Result<AccountVault, String> {
        if let Some(existing) = self.read_account_unlocked(account_id)? {
            return Ok(existing);
        }

        let trimmed = display_name.trim();
        let low = trimmed.to_ascii_lowercase();
        let safe_display_name = if trimmed.is_empty()
            || matches!(
                low.as_str(),
                "mcarmiela" | "[epic] mcarmiela" | "[epic] carmiela" | "carmiela" | "projectruser" | "projectr_dev" | "projectr_offlineuser"
            )
        {
            if account_id == self.primary_account_id {
                self.primary_display_name.as_str()
            } else {
                "Player"
            }
        } else {
            trimmed
        };

        let _guard = self
            .write_lock
            .lock()
            .map_err(|_| "VaultStore write lock poisoned".to_string())?;
        if let Some(existing) = self.read_account_unlocked(account_id)? {
            return Ok(existing);
        }

        let mut vault = crate::catalog::build_default_vault(
            account_id,
            safe_display_name,
            self.config.project.progression_mode,
            self.config.economy.starting_vbucks,
            self.config.economy.starting_return_tickets,
        );
        let _ = crate::exclusivity::sanitize_vault(&mut vault);
        self.write_account_unlocked(&vault)?;
        Ok(vault)
    }

    #[allow(dead_code)]
    pub fn save_account(&self, vault: &AccountVault) -> Result<(), String> {
        let _guard = self
            .write_lock
            .lock()
            .map_err(|_| "VaultStore write lock poisoned".to_string())?;
        let mut clean = vault.clone();
        let _ = crate::exclusivity::sanitize_vault(&mut clean);
        self.write_account_unlocked(&clean)
    }

    pub fn mutate_account<F>(
        &self,
        account_id: &str,
        mutator: F,
    ) -> Result<AccountVault, String>
    where
        F: FnOnce(&mut AccountVault) -> Result<(), String>,
    {
        let _guard = self
            .write_lock
            .lock()
            .map_err(|_| "VaultStore write lock poisoned".to_string())?;
        let mut vault = match self.read_account_unlocked(account_id)? {
            Some(v) => v,
            None => crate::catalog::build_default_vault(
                account_id,
                account_id,
                self.config.project.progression_mode,
                self.config.economy.starting_vbucks,
                self.config.economy.starting_return_tickets,
            ),
        };
        mutator(&mut vault)?;
        let _ = crate::exclusivity::sanitize_vault(&mut vault);
        vault.updated_at = chrono::Utc::now();
        self.write_account_unlocked(&vault)?;
        Ok(vault)
    }

    pub fn switch_progression_mode(
        &self,
        account_id: &str,
        mode: ProgressionMode,
    ) -> Result<AccountVault, String> {
        let _guard = self
            .write_lock
            .lock()
            .map_err(|_| "VaultStore write lock poisoned".to_string())?;
        let existing = match self.read_account_unlocked(account_id)? {
            Some(v) => v,
            None => crate::catalog::build_default_vault(
                account_id,
                account_id,
                self.config.project.progression_mode,
                self.config.economy.starting_vbucks,
                self.config.economy.starting_return_tickets,
            ),
        };
        let mut rebuilt = crate::catalog::build_default_vault(
            &existing.account_id,
            &existing.display_name,
            mode,
            existing.vbucks,
            existing.return_tickets,
        );
        rebuilt.purchase_history = existing.purchase_history;
        if mode == ProgressionMode::Progression {
            rebuilt.xp = existing.xp;
            rebuilt.battle_pass_level = existing.battle_pass_level.clamp(1, 200);
        }
        self.write_account_unlocked(&rebuilt)?;
        Ok(rebuilt)
    }

    pub fn load_shop_catalog(&self) -> Result<Option<ShopAiCatalog>, String> {
        let read_txn = self
            .db
            .begin_read()
            .map_err(|e| format!("redb begin_read failed: {e}"))?;
        let table = read_txn
            .open_table(SHOP_TABLE)
            .map_err(|e| format!("redb open_table failed: {e}"))?;
        if let Some(raw) = table
            .get("current_rotation")
            .map_err(|e| format!("redb get failed: {e}"))?
        {
            let catalog: ShopAiCatalog = serde_json::from_str(raw.value())
                .map_err(|e| format!("Corrupt shop JSON: {e}"))?;
            return Ok(Some(catalog));
        }
        Ok(None)
    }

    pub fn save_shop_catalog(&self, catalog: &ShopAiCatalog) -> Result<(), String> {
        let _guard = self
            .write_lock
            .lock()
            .map_err(|_| "VaultStore write lock poisoned".to_string())?;
        let json = serde_json::to_string(catalog)
            .map_err(|e| format!("Failed to serialize shop catalog: {e}"))?;
        let write_txn = self
            .db
            .begin_write()
            .map_err(|e| format!("redb begin_write failed: {e}"))?;
        {
            let mut table = write_txn
                .open_table(SHOP_TABLE)
                .map_err(|e| format!("redb open_table failed: {e}"))?;
            table
                .insert("current_rotation", json.as_str())
                .map_err(|e| format!("redb insert failed: {e}"))?;
        }
        write_txn
            .commit()
            .map_err(|e| format!("redb commit failed: {e}"))?;
        Ok(())
    }

    pub fn record_shield_event(&self, event: &ShieldTelemetryEvent) -> Result<(), String> {
        let _guard = self
            .write_lock
            .lock()
            .map_err(|_| "VaultStore write lock poisoned".to_string())?;
        let json = serde_json::to_string(event)
            .map_err(|e| format!("Failed to serialize telemetry: {e}"))?;
        let write_txn = self
            .db
            .begin_write()
            .map_err(|e| format!("redb begin_write failed: {e}"))?;
        {
            let mut table = write_txn
                .open_table(TELEMETRY_TABLE)
                .map_err(|e| format!("redb open_table failed: {e}"))?;
            table
                .insert(event.event_id.as_str(), json.as_str())
                .map_err(|e| format!("redb insert failed: {e}"))?;
        }
        write_txn
            .commit()
            .map_err(|e| format!("redb commit failed: {e}"))?;
        Ok(())
    }

    pub fn list_shield_events(&self) -> Result<Vec<ShieldTelemetryEvent>, String> {
        let read_txn = self
            .db
            .begin_read()
            .map_err(|e| format!("redb begin_read failed: {e}"))?;
        let table = read_txn
            .open_table(TELEMETRY_TABLE)
            .map_err(|e| format!("redb open_table failed: {e}"))?;
        let mut out = Vec::new();
        let iter = table.iter().map_err(|e| format!("redb iter failed: {e}"))?;
        for entry in iter {
            let (_, val) = entry.map_err(|e| format!("redb entry failed: {e}"))?;
            if let Ok(evt) = serde_json::from_str::<ShieldTelemetryEvent>(val.value()) {
                out.push(evt);
            }
        }
        out.sort_by(|a, b| b.timestamp.cmp(&a.timestamp));
        Ok(out)
    }

    fn island_key(account_id: &str, slot_index: u8) -> String {
        format!("{}:{}", account_id.trim(), slot_index.clamp(1, CREATIVE_MAX_ISLAND_SLOTS))
    }

    fn read_creative_island_unlocked(
        &self,
        account_id: &str,
        slot_index: u8,
    ) -> Result<Option<CreativeIslandSlot>, String> {
        let key = Self::island_key(account_id, slot_index);
        let read_txn = self
            .db
            .begin_read()
            .map_err(|e| format!("redb begin_read failed: {e}"))?;
        let table = read_txn
            .open_table(CREATIVE_ISLANDS_TABLE)
            .map_err(|e| format!("redb open creative_islands failed: {e}"))?;
        if let Some(raw) = table
            .get(key.as_str())
            .map_err(|e| format!("redb creative get failed: {e}"))?
        {
            let slot: CreativeIslandSlot = serde_json::from_str(raw.value())
                .map_err(|e| format!("Corrupt creative slot JSON for {key}: {e}"))?;
            return Ok(Some(slot));
        }
        Ok(None)
    }

    fn write_creative_island_unlocked(
        &self,
        account_id: &str,
        slot: &CreativeIslandSlot,
    ) -> Result<(), String> {
        let key = Self::island_key(account_id, slot.slot_index);
        let json = serde_json::to_string(slot)
            .map_err(|e| format!("Failed serializing creative slot {key}: {e}"))?;
        let mnemonic = if is_valid_island_code(&slot.island_code) {
            slot.island_code.clone()
        } else {
            normalize_island_code(&slot.island_code)
                .unwrap_or_else(|| generate_island_code(account_id, slot.slot_index))
        };

        let write_txn = self
            .db
            .begin_write()
            .map_err(|e| format!("redb begin_write failed: {e}"))?;
        {
            let mut islands = write_txn
                .open_table(CREATIVE_ISLANDS_TABLE)
                .map_err(|e| format!("redb open creative_islands failed: {e}"))?;
            islands
                .insert(key.as_str(), json.as_str())
                .map_err(|e| format!("redb creative insert failed: {e}"))?;

            let mut mnemonics = write_txn
                .open_table(CREATIVE_MNEMONICS_TABLE)
                .map_err(|e| format!("redb open creative_mnemonics failed: {e}"))?;
            mnemonics
                .insert(mnemonic.as_str(), key.as_str())
                .map_err(|e| format!("redb mnemonic insert failed: {e}"))?;
        }
        write_txn
            .commit()
            .map_err(|e| format!("redb commit failed: {e}"))?;
        Ok(())
    }

    #[allow(dead_code)]
    pub fn get_creative_island(
        &self,
        account_id: &str,
        slot_index: u8,
    ) -> Result<Option<CreativeIslandSlot>, String> {
        self.read_creative_island_unlocked(account_id, slot_index)
    }

    pub fn get_or_init_creative_island(
        &self,
        account_id: &str,
        slot_index: u8,
        build_version: &str,
    ) -> Result<CreativeIslandSlot, String> {
        let clamped = slot_index.clamp(1, CREATIVE_MAX_ISLAND_SLOTS);
        if let Some(existing) = self.read_creative_island_unlocked(account_id, clamped)? {
            return Ok(existing);
        }
        let _guard = self
            .write_lock
            .lock()
            .map_err(|_| "VaultStore write lock poisoned".to_string())?;
        if let Some(existing) = self.read_creative_island_unlocked(account_id, clamped)? {
            return Ok(existing);
        }
        let slot = CreativeIslandSlot::default_for_slot(account_id, clamped, build_version);
        self.write_creative_island_unlocked(account_id, &slot)?;
        Ok(slot)
    }

    pub fn save_creative_island(
        &self,
        account_id: &str,
        slot: &CreativeIslandSlot,
    ) -> Result<(), String> {
        let _guard = self
            .write_lock
            .lock()
            .map_err(|_| "VaultStore write lock poisoned".to_string())?;
        self.write_creative_island_unlocked(account_id, slot)
    }

    pub fn list_creative_islands(&self, account_id: &str) -> Result<Vec<CreativeIslandSlot>, String> {
        let prefix = format!("{}:", account_id.trim());
        let read_txn = self
            .db
            .begin_read()
            .map_err(|e| format!("redb begin_read failed: {e}"))?;
        let table = read_txn
            .open_table(CREATIVE_ISLANDS_TABLE)
            .map_err(|e| format!("redb open creative_islands failed: {e}"))?;
        let mut out = Vec::new();
        for entry in table.iter().map_err(|e| format!("redb iter failed: {e}"))? {
            let (k, v) = entry.map_err(|e| format!("redb entry failed: {e}"))?;
            if k.value().starts_with(&prefix) {
                if let Ok(slot) = serde_json::from_str::<CreativeIslandSlot>(v.value()) {
                    out.push(slot);
                }
            }
        }
        out.sort_by_key(|s| s.slot_index);
        Ok(out)
    }

    pub fn resolve_mnemonic(
        &self,
        mnemonic: &str,
    ) -> Result<Option<(String, CreativeIslandSlot)>, String> {
        let normalized = normalize_island_code(mnemonic).unwrap_or_else(|| mnemonic.trim().to_string());
        let read_txn = self
            .db
            .begin_read()
            .map_err(|e| format!("redb begin_read failed: {e}"))?;
        let mnemonics = read_txn
            .open_table(CREATIVE_MNEMONICS_TABLE)
            .map_err(|e| format!("redb open creative_mnemonics failed: {e}"))?;
        let Some(key_guard) = mnemonics
            .get(normalized.as_str())
            .map_err(|e| format!("redb mnemonic get failed: {e}"))?
        else {
            return Ok(None);
        };
        let key = key_guard.value().to_string();
        let owner = key.split(':').next().unwrap_or("ProjectR_OfflineUser").to_string();

        let islands = read_txn
            .open_table(CREATIVE_ISLANDS_TABLE)
            .map_err(|e| format!("redb open creative_islands failed: {e}"))?;
        let Some(raw) = islands
            .get(key.as_str())
            .map_err(|e| format!("redb creative get failed: {e}"))?
        else {
            return Ok(None);
        };
        let slot: CreativeIslandSlot = serde_json::from_str(raw.value())
            .map_err(|e| format!("Corrupt creative slot JSON for {key}: {e}"))?;
        if slot.deleted {
            return Ok(None);
        }
        Ok(Some((owner, slot)))
    }

    pub fn delete_creative_island(
        &self,
        account_id: &str,
        slot_index: u8,
    ) -> Result<CreativeIslandSlot, String> {
        let _guard = self
            .write_lock
            .lock()
            .map_err(|_| "VaultStore write lock poisoned".to_string())?;
        let mut slot = self
            .read_creative_island_unlocked(account_id, slot_index)?
            .ok_or_else(|| format!("Island slot {slot_index} not found"))?;
        slot.deleted = true;
        slot.deleted_at = Some(chrono::Utc::now());
        slot.updated_at = chrono::Utc::now();
        self.write_creative_island_unlocked(account_id, &slot)?;
        Ok(slot)
    }

    pub fn restore_deleted_creative_island(
        &self,
        account_id: &str,
        slot_index: u8,
    ) -> Result<CreativeIslandSlot, String> {
        let _guard = self
            .write_lock
            .lock()
            .map_err(|_| "VaultStore write lock poisoned".to_string())?;
        let mut slot = self
            .read_creative_island_unlocked(account_id, slot_index)?
            .ok_or_else(|| format!("Island slot {slot_index} not found"))?;
        slot.deleted = false;
        slot.deleted_at = None;
        slot.updated_at = chrono::Utc::now();
        self.write_creative_island_unlocked(account_id, &slot)?;
        Ok(slot)
    }

    pub fn duplicate_creative_island(
        &self,
        account_id: &str,
        src_slot: u8,
        dst_slot: Option<u8>,
        build_version: &str,
    ) -> Result<CreativeIslandSlot, String> {
        let _guard = self
            .write_lock
            .lock()
            .map_err(|_| "VaultStore write lock poisoned".to_string())?;
        let source = self
            .read_creative_island_unlocked(account_id, src_slot)?
            .unwrap_or_else(|| CreativeIslandSlot::default_for_slot(account_id, src_slot, build_version));
        let target_idx = match dst_slot {
            Some(idx) => idx.clamp(1, CREATIVE_MAX_ISLAND_SLOTS),
            None => {
                let mut chosen = 1u8;
                for candidate in 1..=CREATIVE_MAX_ISLAND_SLOTS {
                    if self.read_creative_island_unlocked(account_id, candidate)?.is_none() {
                        chosen = candidate;
                        break;
                    }
                }
                chosen
            }
        };
        let mut copy = source;
        copy.slot_index = target_idx;
        copy.island_code = generate_island_code(account_id, target_idx);
        copy.title = format!("{} (Copy)", copy.title);
        copy.published = false;
        copy.deleted = false;
        copy.deleted_at = None;
        copy.updated_at = chrono::Utc::now();
        self.write_creative_island_unlocked(account_id, &copy)?;
        Ok(copy)
    }

    pub fn upsert_asset_manifest(&self, entry: &AssetManifestEntry) -> Result<(), String> {
        let _guard = self
            .write_lock
            .lock()
            .map_err(|_| "VaultStore write lock poisoned".to_string())?;
        let key = entry.bare_id.trim().to_ascii_lowercase();
        let json = serde_json::to_string(entry)
            .map_err(|e| format!("Failed serializing asset manifest {key}: {e}"))?;
        let write_txn = self
            .db
            .begin_write()
            .map_err(|e| format!("redb begin_write failed: {e}"))?;
        {
            let mut table = write_txn
                .open_table(ASSET_MANIFEST_TABLE)
                .map_err(|e| format!("redb open asset_manifest failed: {e}"))?;
            table
                .insert(key.as_str(), json.as_str())
                .map_err(|e| format!("redb asset_manifest insert failed: {e}"))?;
        }
        write_txn
            .commit()
            .map_err(|e| format!("redb commit failed: {e}"))?;
        Ok(())
    }

    #[allow(dead_code)]
    pub fn get_asset_manifest(&self, bare_or_template_id: &str) -> Result<Option<AssetManifestEntry>, String> {
        let bare = bare_or_template_id
            .split(':')
            .last()
            .unwrap_or(bare_or_template_id)
            .trim()
            .to_ascii_lowercase();
        let read_txn = self
            .db
            .begin_read()
            .map_err(|e| format!("redb begin_read failed: {e}"))?;
        let table = read_txn
            .open_table(ASSET_MANIFEST_TABLE)
            .map_err(|e| format!("redb open asset_manifest failed: {e}"))?;
        if let Some(raw) = table
            .get(bare.as_str())
            .map_err(|e| format!("redb asset_manifest get failed: {e}"))?
        {
            let entry: AssetManifestEntry = serde_json::from_str(raw.value())
                .map_err(|e| format!("Corrupt asset_manifest JSON for {bare}: {e}"))?;
            return Ok(Some(entry));
        }
        Ok(None)
    }

    pub fn list_asset_manifest(&self) -> Result<Vec<AssetManifestEntry>, String> {
        let read_txn = self
            .db
            .begin_read()
            .map_err(|e| format!("redb begin_read failed: {e}"))?;
        let table = read_txn
            .open_table(ASSET_MANIFEST_TABLE)
            .map_err(|e| format!("redb open asset_manifest failed: {e}"))?;
        let mut out = Vec::new();
        for row in table.iter().map_err(|e| format!("redb iter failed: {e}"))? {
            let (_, val) = row.map_err(|e| format!("redb entry failed: {e}"))?;
            if let Ok(entry) = serde_json::from_str::<AssetManifestEntry>(val.value()) {
                out.push(entry);
            }
        }
        Ok(out)
    }

    fn preset_key(account_id: &str, name: &str) -> String {
        format!("{}:{}", account_id.trim(), name.trim().to_ascii_lowercase())
    }

    pub fn save_locker_preset(&self, preset: &CosmeticPreset) -> Result<(), String> {
        let _guard = self
            .write_lock
            .lock()
            .map_err(|_| "VaultStore write lock poisoned".to_string())?;
        let key = Self::preset_key(&preset.account_id, &preset.name);
        let json = serde_json::to_string(preset)
            .map_err(|e| format!("Failed serializing locker preset {key}: {e}"))?;
        let write_txn = self
            .db
            .begin_write()
            .map_err(|e| format!("redb begin_write failed: {e}"))?;
        {
            let mut table = write_txn
                .open_table(LOCKER_PRESETS_TABLE)
                .map_err(|e| format!("redb open locker_presets failed: {e}"))?;
            table
                .insert(key.as_str(), json.as_str())
                .map_err(|e| format!("redb locker_presets insert failed: {e}"))?;
        }
        write_txn
            .commit()
            .map_err(|e| format!("redb commit failed: {e}"))?;
        Ok(())
    }

    pub fn load_locker_preset(
        &self,
        account_id: &str,
        name: &str,
    ) -> Result<Option<CosmeticPreset>, String> {
        let key = Self::preset_key(account_id, name);
        let read_txn = self
            .db
            .begin_read()
            .map_err(|e| format!("redb begin_read failed: {e}"))?;
        let table = read_txn
            .open_table(LOCKER_PRESETS_TABLE)
            .map_err(|e| format!("redb open locker_presets failed: {e}"))?;
        if let Some(raw) = table
            .get(key.as_str())
            .map_err(|e| format!("redb locker_presets get failed: {e}"))?
        {
            let preset: CosmeticPreset = serde_json::from_str(raw.value())
                .map_err(|e| format!("Corrupt locker preset JSON for {key}: {e}"))?;
            return Ok(Some(preset));
        }
        Ok(None)
    }

    pub fn list_locker_presets(&self, account_id: &str) -> Result<Vec<CosmeticPreset>, String> {
        let prefix = format!("{}:", account_id.trim());
        let read_txn = self
            .db
            .begin_read()
            .map_err(|e| format!("redb begin_read failed: {e}"))?;
        let table = read_txn
            .open_table(LOCKER_PRESETS_TABLE)
            .map_err(|e| format!("redb open locker_presets failed: {e}"))?;
        let mut out = Vec::new();
        for row in table.iter().map_err(|e| format!("redb iter failed: {e}"))? {
            let (k, v) = row.map_err(|e| format!("redb entry failed: {e}"))?;
            if k.value().starts_with(&prefix) {
                if let Ok(preset) = serde_json::from_str::<CosmeticPreset>(v.value()) {
                    out.push(preset);
                }
            }
        }
        out.sort_by(|a, b| a.name.cmp(&b.name));
        Ok(out)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use project_r_shared::{CreativeAssetCategory, CreativeIslandActorsPayload, CreativePlacedActor};
    use std::collections::BTreeMap;

    #[test]
    fn fresh_vaults_generate_distinct_accounts_and_never_use_legacy_dev_identity() {
        let base_dir = std::env::temp_dir().join(format!("projectr_redb_fresh_{}", std::process::id()));
        let _ = fs::remove_dir_all(&base_dir);
        fs::create_dir_all(&base_dir).unwrap();

        let mut offline_cfg = ProjectRConfig::default();
        offline_cfg.project.mode = "offline_single_player".to_string();
        offline_cfg.storage.database_dir = base_dir.to_string_lossy().to_string();
        offline_cfg.storage.database_file = base_dir.join("offline_vault.redb").to_string_lossy().to_string();

        let mut online_cfg = ProjectRConfig::default();
        online_cfg.project.mode = "online_multiplayer".to_string();
        online_cfg.storage.database_dir = base_dir.to_string_lossy().to_string();
        online_cfg.storage.database_file = base_dir.join("online_vault.redb").to_string_lossy().to_string();

        let offline = VaultStore::open(&offline_cfg).unwrap();
        let online = VaultStore::open(&online_cfg).unwrap();

        assert!(offline.primary_account_id().starts_with("ProjectR_"));
        assert!(online.primary_account_id().starts_with("ProjectR_"));
        assert_ne!(offline.primary_account_id(), online.primary_account_id());
        assert_ne!(offline.primary_account_id(), "ProjectR_OfflineUser");
        assert_ne!(offline.primary_display_name().to_ascii_lowercase(), "mcarmiela");
        assert_ne!(online.primary_display_name().to_ascii_lowercase(), "mcarmiela");
        let primary_vault = offline
            .get_or_create_account(offline.primary_account_id(), offline.primary_display_name())
            .unwrap();
        assert_eq!(primary_vault.account_id, offline.primary_account_id());
        assert_eq!(primary_vault.display_name, offline.primary_display_name());
        let legacy = offline
            .get_or_create_account("legacy_user", "mcarmiela")
            .unwrap();
        assert_eq!(legacy.display_name, "Player");

        let saved_account_id = offline.primary_account_id().to_string();
        let saved_display_name = offline.primary_display_name().to_string();
        drop(offline);
        drop(online);
        let reopened = VaultStore::open(&offline_cfg).unwrap();
        assert_eq!(reopened.primary_account_id(), saved_account_id);
        assert_eq!(reopened.primary_display_name(), saved_display_name);
        let _ = fs::remove_dir_all(&base_dir);
    }

    #[test]
    fn offline_and_online_vaults_remain_strictly_isolated_for_creative_islands() {
        let base_dir = std::env::temp_dir().join(format!("projectr_redb_creative_{}", std::process::id()));
        let _ = fs::remove_dir_all(&base_dir);
        fs::create_dir_all(&base_dir).unwrap();

        let mut offline_cfg = ProjectRConfig::default();
        offline_cfg.project.mode = "offline_single_player".to_string();
        offline_cfg.storage.database_dir = base_dir.to_string_lossy().to_string();
        offline_cfg.storage.database_file = base_dir.join("offline_vault.redb").to_string_lossy().to_string();

        let mut online_cfg = ProjectRConfig::default();
        online_cfg.project.mode = "online_multiplayer".to_string();
        online_cfg.storage.database_dir = base_dir.to_string_lossy().to_string();
        online_cfg.storage.database_file = base_dir.join("online_vault.redb").to_string_lossy().to_string();

        let offline_store = VaultStore::open(&offline_cfg).unwrap();
        let online_store = VaultStore::open(&online_cfg).unwrap();

        let mut slot = offline_store
            .get_or_init_creative_island("creator_offline", 1, "44.10")
            .unwrap();
        slot.title = "Secret Offline Island".to_string();
        slot.published = true;
        slot.encode_actors_payload(&CreativeIslandActorsPayload {
            schema_version: 1,
            current_memory: 350,
            max_memory: 100_000,
            actors: vec![CreativePlacedActor {
                actor_id: "dev_1".to_string(),
                asset_name: "CP_Device_Trigger".to_string(),
                class_path: "/Game/Creative/Devices/CP_Device_Trigger.CP_Device_Trigger_C".to_string(),
                category: CreativeAssetCategory::Device,
                location: [100.0, 200.0, 0.0],
                rotation: [0.0, 0.0, 0.0],
                scale: [1.0, 1.0, 1.0],
                memory_cost: 350,
                property_overrides: BTreeMap::new(),
                channel_bindings: vec![],
                direct_bindings: vec![],
            }],
        })
        .unwrap();
        offline_store.save_creative_island("creator_offline", &slot).unwrap();

        // Offline mnemonic resolves only on offline store, NEVER leaks to online_vault.redb
        assert!(offline_store.resolve_mnemonic(&slot.island_code).unwrap().is_some());
        assert!(online_store.resolve_mnemonic(&slot.island_code).unwrap().is_none());

        // Soft delete hides mnemonic until restored
        let deleted = offline_store.delete_creative_island("creator_offline", 1).unwrap();
        assert!(deleted.deleted);
        assert!(offline_store.resolve_mnemonic(&slot.island_code).unwrap().is_none());
        let restored = offline_store.restore_deleted_creative_island("creator_offline", 1).unwrap();
        assert!(!restored.deleted);
        assert!(offline_store.resolve_mnemonic(&slot.island_code).unwrap().is_some());

        // Duplicate to slot 2
        let dup = offline_store
            .duplicate_creative_island("creator_offline", 1, Some(2), "44.10")
            .unwrap();
        assert_eq!(dup.slot_index, 2);
        assert_ne!(dup.island_code, slot.island_code);

        let _ = fs::remove_dir_all(&base_dir);
    }

    #[test]
    fn founder_milestone_timestamps_and_fngg_deflate_roundtrip_test() {
        let base_dir = std::env::temp_dir().join(format!("projectr_founder_test_{}", std::process::id()));
        let _ = fs::remove_dir_all(&base_dir);
        fs::create_dir_all(&base_dir).unwrap();

        let mut cfg = ProjectRConfig::default();
        cfg.storage.database_dir = base_dir.to_string_lossy().to_string();
        cfg.storage.database_file = base_dir.join("vault.redb").to_string_lossy().to_string();

        let store = VaultStore::open(&cfg).unwrap();
        let vault = store.get_or_create_account("founder_account", "FounderUser").unwrap();

        let athena = vault.profiles.get("athena").expect("athena profile missing");
        let common = vault.profiles.get("common_core").expect("common_core profile missing");

        assert_eq!(athena.created.to_rfc3339(), "2017-09-12T00:00:00+00:00");
        assert_eq!(common.created.to_rfc3339(), "2017-07-25T00:00:00+00:00");

        let payload = format!(
            "2017-09-12T00:00:00.000Z,vb={},al={},lw=0,bl={},nm=FounderUser,1,16,11,7,65,100,701",
            vault.vbucks, vault.battle_pass_level, vault.battle_pass_level
        );
        let encoded = crate::connectors::fngg::encode_for_fortnite_gg(&payload).unwrap();
        let fngg_url = format!("{}{encoded}", crate::connectors::fngg::FORTNITE_GG_LOCKER_URL_PREFIX);
        assert!(fngg_url.starts_with("https://fortnite.gg/my-locker?items="));

        let extracted_b64 = fngg_url
            .strip_prefix(crate::connectors::fngg::FORTNITE_GG_LOCKER_URL_PREFIX)
            .unwrap();
        let parsed = crate::connectors::fngg::decode_fngg_payload(extracted_b64).unwrap();
        assert_eq!(parsed.created, "2017-09-12T00:00:00.000Z");
        assert_eq!(parsed.vbucks, Some(vault.vbucks));
        assert_eq!(parsed.book_level, Some(vault.battle_pass_level as u64));
        assert_eq!(parsed.item_ids, vec![1, 17, 28, 35, 100, 200, 901]);

        let _ = fs::remove_dir_all(&base_dir);
    }
}
