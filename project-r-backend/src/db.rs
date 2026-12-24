use dashmap::DashMap;
use project_r_shared::{AccountVault, ProgressionMode, ProjectRConfig, ShieldTelemetryEvent, ShopAiCatalog};
use redb::{Database, ReadableTable, TableDefinition};
use std::fs;
use std::path::Path;
use std::sync::{Arc, Mutex};

const ACCOUNTS_TABLE: TableDefinition<&str, &str> = TableDefinition::new("accounts");
const SHOP_TABLE: TableDefinition<&str, &str> = TableDefinition::new("shop_ai");
const TELEMETRY_TABLE: TableDefinition<&str, &str> = TableDefinition::new("shield_telemetry");
const META_TABLE: TableDefinition<&str, &str> = TableDefinition::new("meta");
const CURRENT_SCHEMA_VERSION: u32 = 2;

pub struct VaultStore {
    db: Database,
    write_lock: Mutex<()>,
    cache: DashMap<String, AccountVault>,
    config: ProjectRConfig,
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

        let store = Arc::new(Self {
            db,
            write_lock: Mutex::new(()),
            cache: DashMap::new(),
            config: config.clone(),
        });

        // Pre-warm default offline account if missing.
        let _ = store.get_or_create_account("ProjectR_OfflineUser", "ProjectRUser")?;
        Ok(store)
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
            let vault: AccountVault = serde_json::from_str(raw.value())
                .map_err(|e| format!("Corrupt vault JSON for {account_id}: {e}"))?;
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

    pub fn get_or_create_account(
        &self,
        account_id: &str,
        display_name: &str,
    ) -> Result<AccountVault, String> {
        if let Some(existing) = self.read_account_unlocked(account_id)? {
            return Ok(existing);
        }

        let _guard = self
            .write_lock
            .lock()
            .map_err(|_| "VaultStore write lock poisoned".to_string())?;
        if let Some(existing) = self.read_account_unlocked(account_id)? {
            return Ok(existing);
        }

        let vault = crate::catalog::build_default_vault(
            account_id,
            display_name,
            self.config.project.progression_mode,
            self.config.economy.starting_vbucks,
            self.config.economy.starting_return_tickets,
        );
        self.write_account_unlocked(&vault)?;
        Ok(vault)
    }

    #[allow(dead_code)]
    pub fn save_account(&self, vault: &AccountVault) -> Result<(), String> {
        let _guard = self
            .write_lock
            .lock()
            .map_err(|_| "VaultStore write lock poisoned".to_string())?;
        self.write_account_unlocked(vault)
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
}
