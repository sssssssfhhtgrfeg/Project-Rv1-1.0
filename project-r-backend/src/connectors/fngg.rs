//! Earliest Founder milestone timestamps and Fortnite.gg locker export links.
//!
//! The Fortnite.gg locker import payload is a plain-text string:
//!
//! `{created},{account metadata tokens},{delta-encoded numeric item ids}`
//!
//! * `created` is the first token. Fortnite.gg shows it as
//!   "First played Battle Royale: Sep 12, 2017" on the locker page.
//! * Account metadata tokens use `key=value` (for example `vb=1000000`,
//!   `al=1000`, `lw=42`, `bl=1000`, `nm=ProjectRUser`). Fortnite.gg only
//!   reads numeric tokens as item deltas, so `key=value` tokens count as
//!   zero deltas (item id 0 is ignored by the site).
//! * Item ids are sorted ascending and stored as deltas from the previous id
//!   (the first id is stored as-is). This is Fortnite.gg's native format.
//!
//! The payload is compressed with raw DEFLATE (no zlib/gzip header) and
//! encoded with URL-safe Base64 without padding.

use crate::services::asset_resolver::resolve_legacy_alias;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine as _;
use chrono::Utc;
#[cfg(test)]
use chrono::{DateTime, TimeZone};
use flate2::write::DeflateEncoder;
use flate2::Compression;
use project_r_shared::{AccountVault, McpItem, McpProfileId};
#[cfg(test)]
use project_r_shared::McpProfile;
use serde::Serialize;
use serde_json::{json, Value};
#[cfg(test)]
use serde_json::Map;
use std::collections::{BTreeSet, HashMap, HashSet};
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, SystemTime};
use tokio::sync::{Mutex as AsyncMutex, RwLock as AsyncRwLock};
use uuid::Uuid;

/// Earliest Battle Royale Save the World Founders' Public Test launch.
pub const ATHENA_CREATED_MILESTONE_ISO: &str = "2017-09-12T00:00:00.000Z";
/// Save the World Early Access launch.
#[cfg(test)]
pub const COMMON_CORE_CREATED_MILESTONE_ISO: &str = "2017-07-25T00:00:00.000Z";

pub const FORTNITE_GG_ITEMS_API_URL: &str = "https://fortnite.gg/api/items.json";
pub const FORTNITE_GG_ITEMS_CACHE_PATH: &str = "./data/cache/fngg_items.json";
/// Portal cosmetic metadata index (contains `isReleased` and Item Shop `shopDays`).
pub const FNGG_META_INDEX_PATH: &str = "./cache/cosmetics/metadata_index.json";
/// Swept unreleased catalog ids and Fortnite.gg bundle keys (`itemIds`, `bundleKeys`).
pub const FNGG_UNRELEASED_PATH: &str = "./data/fngg_unreleased.json";
/// Portal-generated locker profile (`portal_vault` -> `syncVaultAthenaFile()`).
/// In Unlock All this holds every released cosmetic (unreleased excluded).
pub const PORTAL_ATHENA_JSON_PATH: &str = "ProjectR_Data/athena.json";
pub const FORTNITE_GG_LOCKER_URL_PREFIX: &str = "https://fortnite.gg/my-locker?items=";
pub const ITEM_MAP_MAX_AGE: Duration = Duration::from_secs(24 * 60 * 60);

#[cfg(test)]
pub const CURRENCY_MTX_PURCHASED: &str = "Currency:MtxPurchased";
pub const CURRENCY_MTX_GIVEAWAY: &str = "Currency:MtxGiveaway";
pub const CURRENCY_MTX_COMPLIMENTARY: &str = "Currency:MtxComplimentary";

/// Cosmetic template prefixes stored in `athena` that Fortnite.gg can import.
/// Every `athena` item is looked up in the Fortnite.gg map regardless of prefix;
/// this list is used for `common_core` grant filtering and documentation.
pub const ATHENA_EXPORT_PREFIXES: &[&str] = &[
    "AthenaCharacter",
    "AthenaBackpack",
    "AthenaPickaxe",
    "AthenaGlider",
    "AthenaDance",
    "AthenaItemWrap",
    "AthenaSkyDiveContrail",
    "AthenaLoadingScreen",
    "AthenaMusicPack",
    "AthenaEmoji",
    "AthenaSpray",
    "AthenaToy",
    "AthenaShoes",
    "AthenaPetCarrier",
    "CosmeticShoes",
    "CosmeticCompanion",
    "BannerToken",
    "JunoOutfitStyle",
    "JunoBuildingProp",
    "JunoBuildingSet",
    "BeanOutfit",
    "VehicleCosmetics_Skin",
    "VehicleCosmetics_Wheel",
    "VehicleCosmetics_Body",
    "VehicleCosmetics_Booster",
    "VehicleCosmetics_DriftTrail",
    "SparksSong",
    "SparksGuitar",
    "SparksBass",
    "SparksDrum",
    "SparksKeyboard",
    "SparksMic",
    "SparksAura",
];

/// `common_core` packs, banners and Founder tokens that may map to Fortnite.gg ids.
const COMMON_CORE_TOKEN_PREFIXES: &[&str] = &[
    "HomebaseBannerIcon",
    "HomebaseBannerColor",
    "CardPack",
    "Token",
    "Entitlement",
];

/// Extra legacy alias -> canonical id pairs (in addition to
/// `asset_resolver::resolve_legacy_alias`).
const EXTRA_FNGG_ALIASES: &[(&str, &str)] = &[
    (
        "cid_412_athena_commando_f_raptor",
        "cid_397_athena_commando_f_treasurehunterfashion",
    ),
    ("cid_a_406_athena_commando_m_webhead", "character_fearlessflighthero"),
    ("petid_001_dog", "petcarrier_001_dog"),
    ("petid_002_chameleon", "petcarrier_002_chameleon"),
    ("petid_003_dragon", "petcarrier_003_dragon"),
    ("petid_004_hamster", "petcarrier_004_hamster"),
    ("petid_005_wolf", "petcarrier_005_wolf"),
    ("petid_006_gingerbread", "petcarrier_006_gingerbread"),
    ("petid_007_woodsy", "petcarrier_007_woodsy"),
    ("petid_008_fox", "petcarrier_008_fox"),
    ("petid_009_cat", "petcarrier_009_cat"),
    ("bid_tbd_mechanicalengineer_owl", "bid_533_mechanicalengineer"),
    ("glider_founder_umbrella", "founderumbrella"),
    ("umbrella_founders", "founderumbrella"),
];

/// Bundled fallback item map so exports keep working offline.
/// Every id below is verified from the project's Fortnite.gg icon tables.
pub const BUNDLED_FNGG_ITEM_IDS: &[(&str, u64)] = &[
    ("cid_694_athena_commando_m_catburglar", 261), // Midas
    ("cid_690_athena_commando_m_midas_gold", 261),
    ("cid_701_athena_commando_m_bananaagent", 253), // Agent Peely
    ("cid_694_athena_commando_m_bananaagent_gold", 253),
    ("cid_566_athena_commando_m_crazyeight", 380), // 8-Ball
    ("cid_563_athena_commando_m_8ball", 380),
    ("cid_028_athena_commando_f", 899), // Renegade Raider
    ("cid_028_athena_commando_f_renegaderaider", 899),
    ("cid_017_athena_commando_m", 910), // Aerial Assault Trooper
    ("cid_017_athena_commando_m_aerialassault", 910),
    ("cid_030_athena_commando_m_halloween", 897), // Skull Trooper
    ("cid_029_athena_commando_f_halloween", 898), // Ghoul Trooper
    ("cid_035_athena_commando_m_medieval", 892), // Black Knight
    ("cid_703_athena_commando_m_cyclone", 251), // Travis Scott
    ("character_fearlessflighthero", 9656), // Spider-Man
    ("cid_a_406_athena_commando_m_webhead", 9656),
    ("cid_971_athena_commando_m_jupiter_s0z6m", 3281), // Master Chief
    ("cid_971_athena_commando_m_jupiter", 3281),
    ("cid_397_athena_commando_f_treasurehunterfashion", 545), // Aura
    ("cid_102_athena_commando_m_raven", 825), // Raven
    ("cid_044_athena_commando_f_scipop", 883), // Brite Bomber
    ("cid_161_athena_commando_m_drift", 766), // Drift
    ("cid_693_athena_commando_m_buffcat", 260), // Meowscles
    ("cid_096_athena_commando_f_founder", 831), // Rose Team Leader
    ("cid_095_athena_commando_m_founder", 832), // Warpaint
    ("cid_a_046_athena_commando_f_assembler", 4493), // Robo Ray
    ("cid_a_102_athena_commando_m_assemblel", 4901), // Lok Bot
    ("cid_116_athena_commando_m_carbideblack", 811), // Omega
    ("cid_540_athena_commando_m_meteormanremix", 405), // The Scientist
    ("cid_a_286_athena_commando_m_turtleneck", 6022), // The Foundation
    ("cid_883_athena_commando_m_chonejonesy", 52), // Jonesy
    ("bid_004_blackknight", 1606), // Black Shield
    ("bid_033_founderfemale", 2056), // Skirmish
    ("bid_050_founderfemale", 2056),
    ("bid_619_turbo", 1941), // Octane / Turbo back bling
    ("pickaxe_id_179_starwand", 2642), // Star Wand
    ("pickaxe_id_178_starwand", 2642),
    ("pickaxe_lockjaw", 2550), // Raiders Revenge
    ("halloweenscythe", 2555), // Reaper Scythe
    ("eid_takethel", 4032), // Take The L
    ("eid_griddles", 4674), // Get Griddy
    ("eid_griddy", 4674),
    ("wrap_201_catburglar", 3128), // Midas Memory
    ("wrap_042_gold", 3128),
    ("glider_warthog", 1379), // Mako
    ("glider_id_001_shark", 1379),
    ("founderglider", 1323), // Founder's Glider
    ("founderumbrella", 1324), // Founder's Umbrella
    ("glider_founder_umbrella", 1324),
    ("umbrella_founders", 1324),
    ("solo_umbrella", 1495), // Standard Umbrella
    ("shoes_atlasbrightattire", 23598), // Kicks
    ("shoes_airjordan1_chicago", 23598),
    ("emoji_battlebus", 1016), // Battle Bus emoji
];

pub type FnggItemMap = HashMap<String, String>;

#[cfg(test)]
pub fn athena_created_milestone() -> DateTime<Utc> {
    Utc.with_ymd_and_hms(2017, 9, 12, 0, 0, 0)
        .single()
        .expect("valid athena Founder milestone")
}

#[cfg(test)]
pub fn common_core_created_milestone() -> DateTime<Utc> {
    Utc.with_ymd_and_hms(2017, 7, 25, 0, 0, 0)
        .single()
        .expect("valid common_core Founder milestone")
}

/// Compiled-in item map used when no disk/network map is available.
pub fn bundled_items_map() -> FnggItemMap {
    let mut map = FnggItemMap::new();
    for (id, num) in BUNDLED_FNGG_ITEM_IDS {
        map.insert((*id).to_string(), num.to_string());
    }
    map
}

/// Parse a Fortnite.gg items JSON object (`templateId -> numericId`) into a
/// normalized lowercase map with numeric string values.
pub fn parse_item_map_value(value: &Value) -> FnggItemMap {
    let mut out = FnggItemMap::new();
    let Some(obj) = value.as_object() else {
        return out;
    };
    for (key, val) in obj {
        let clean_key = key.trim().to_ascii_lowercase();
        let num = val
            .as_str()
            .map(|s| s.trim().to_string())
            .or_else(|| val.as_u64().map(|n| n.to_string()))
            .unwrap_or_default();
        if clean_key.is_empty() || num.is_empty() || !num.bytes().all(|b| b.is_ascii_digit()) {
            continue;
        }
        if let Ok(parsed) = num.parse::<u64>() {
            if parsed > 0 {
                out.insert(clean_key, parsed.to_string());
            }
        }
    }
    out
}

fn read_item_map_cache(path: &Path) -> Option<FnggItemMap> {
    let raw = fs::read_to_string(path).ok()?;
    let value: Value = serde_json::from_str(&raw).ok()?;
    let map = parse_item_map_value(&value);
    if map.is_empty() {
        None
    } else {
        Some(map)
    }
}

fn disk_cache_is_fresh(path: &Path) -> bool {
    fs::metadata(path)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|modified| SystemTime::now().duration_since(modified).ok())
        .is_some_and(|age| age < ITEM_MAP_MAX_AGE)
}

fn write_item_map_cache(path: &Path, map: &FnggItemMap) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent)
                .map_err(|e| format!("Failed to create {}: {e}", parent.display()))?;
        }
    }
    let serialized =
        serde_json::to_string(map).map_err(|e| format!("Failed to serialize item map: {e}"))?;
    let tmp_path = path.with_extension("json.tmp");
    fs::write(&tmp_path, serialized.as_bytes())
        .map_err(|e| format!("Failed to write {}: {e}", tmp_path.display()))?;
    if fs::rename(&tmp_path, path).is_err() {
        let _ = fs::remove_file(&tmp_path);
        fs::write(path, serialized.as_bytes())
            .map_err(|e| format!("Failed to write {}: {e}", path.display()))?;
    }
    Ok(())
}

struct CachedItemMap {
    map: Arc<FnggItemMap>,
    loaded_at: SystemTime,
}

/// Loads and caches Fortnite.gg's public item map in `./data/cache/fngg_items.json`.
/// The disk cache is refreshed at most once every 24 hours.
pub struct FnggService {
    http: reqwest::Client,
    cache_path: PathBuf,
    memory: AsyncRwLock<Option<CachedItemMap>>,
    refresh_lock: AsyncMutex<()>,
}

impl FnggService {
    pub fn new() -> Self {
        Self::with_cache_path(FORTNITE_GG_ITEMS_CACHE_PATH)
    }

    pub fn with_cache_path(cache_path: impl Into<PathBuf>) -> Self {
        let http = reqwest::Client::builder()
            .timeout(Duration::from_secs(15))
            .user_agent("ProjectR-Backend/1.0 (Fortnite.gg locker exporter)")
            .build()
            .unwrap_or_else(|_| reqwest::Client::new());
        Self {
            http,
            cache_path: cache_path.into(),
            memory: AsyncRwLock::new(None),
            refresh_lock: AsyncMutex::new(()),
        }
    }

    async fn fresh_memory_map(&self) -> Option<Arc<FnggItemMap>> {
        let guard = self.memory.read().await;
        let cached = guard.as_ref()?;
        let fresh = cached
            .loaded_at
            .elapsed()
            .map(|age| age < ITEM_MAP_MAX_AGE)
            .unwrap_or(false);
        if fresh {
            Some(cached.map.clone())
        } else {
            None
        }
    }

    async fn remember(&self, map: Arc<FnggItemMap>) {
        *self.memory.write().await = Some(CachedItemMap {
            map,
            loaded_at: SystemTime::now(),
        });
    }

    fn merge_with_bundled(&self, overlay: FnggItemMap) -> FnggItemMap {
        let mut map = bundled_items_map();
        for (key, value) in overlay {
            map.insert(key, value);
        }
        map
    }

    async fn fetch_remote_item_map(&self) -> Option<FnggItemMap> {
        let resp = self
            .http
            .get(FORTNITE_GG_ITEMS_API_URL)
            .send()
            .await
            .ok()?;
        if !resp.status().is_success() {
            return None;
        }
        let value: Value = resp.json().await.ok()?;
        let map = parse_item_map_value(&value);
        if map.is_empty() {
            None
        } else {
            Some(map)
        }
    }

    /// Return the item map. Order: fresh memory -> fresh disk cache -> network
    /// refresh (writes disk cache) -> stale disk cache -> bundled fallback.
    pub async fn item_map(&self) -> Arc<FnggItemMap> {
        if let Some(map) = self.fresh_memory_map().await {
            return map;
        }
        let _guard = self.refresh_lock.lock().await;
        if let Some(map) = self.fresh_memory_map().await {
            return map;
        }

        // Fresh disk cache: respect the 24 hour refresh limit and skip the network.
        if disk_cache_is_fresh(&self.cache_path) {
            if let Some(disk) = read_item_map_cache(&self.cache_path) {
                let map = Arc::new(self.merge_with_bundled(disk));
                self.remember(map.clone()).await;
                return map;
            }
        }

        if let Some(remote) = self.fetch_remote_item_map().await {
            let disk_cache_path = self.cache_path.clone();
            let _ = write_item_map_cache(&disk_cache_path, &remote);
            let map = Arc::new(self.merge_with_bundled(remote));
            self.remember(map.clone()).await;
            return map;
        }

        // Offline: use a stale disk cache if present, then the bundled map.
        let stale_disk = read_item_map_cache(&self.cache_path).unwrap_or_default();
        let map = Arc::new(self.merge_with_bundled(stale_disk));
        self.remember(map.clone()).await;
        map
    }
}

impl FnggService {
    /// Read the disk/bundled Fortnite.gg item map without touching the network.
    pub fn item_map_local(&self) -> FnggItemMap {
        let disk = read_item_map_cache(&self.cache_path).unwrap_or_default();
        self.merge_with_bundled(disk)
    }

    /// Build cached lookup tables from the Fortnite.gg item map, local catalog
    /// manifest and any cached Fortnite-API cosmetic metadata. Never touches the
    /// network so imports keep working offline.
    pub fn lookup_tables_local(
        &self,
        manifest: &[project_r_shared::AssetManifestEntry],
    ) -> FnggLookupTables {
        let map = self.item_map_local();
        let mut tables = FnggLookupTables::from_item_map_and_manifest(&map, manifest);
        if let Ok(raw) = fs::read_to_string(FNGG_API_MAPPING_CACHE_PATH) {
            if let Ok(value) = serde_json::from_str::<Value>(&raw) {
                tables.merge_fortnite_api_cosmetics(&value);
            }
        }
        tables
    }

    pub async fn lookup_tables_refresh(
        &self,
        manifest: &[project_r_shared::AssetManifestEntry],
    ) -> FnggLookupTables {
        let map = self.item_map().await;
        let mut tables = FnggLookupTables::from_item_map_and_manifest(&map, manifest);
        let value = load_fortnite_api_mapping(&self.http, Path::new(FNGG_API_MAPPING_CACHE_PATH)).await;
        tables.merge_fortnite_api_cosmetics(&value);
        tables
    }
}

impl Default for FnggService {
    fn default() -> Self {
        Self::new()
    }
}

/// Account stats shown in the Fortnite.gg header embed and payload metadata.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FounderAccountStats {
    pub account_level: u64,
    pub lifetime_wins: u64,
    pub book_level: u64,
    pub mtx_purchased: i64,
    pub mtx_giveaway: i64,
    pub mtx_complimentary: i64,
}

impl FounderAccountStats {
    pub fn vbucks_total(&self) -> i64 {
        self.mtx_purchased + self.mtx_giveaway + self.mtx_complimentary
    }
}

/// Read accurate account level, wins, book level and V-Bucks balances from a vault.
pub fn founder_account_stats(vault: &AccountVault) -> FounderAccountStats {
    let athena_attrs = vault
        .profiles
        .get(McpProfileId::Athena.as_str())
        .and_then(|p| p.stats.get("attributes"));
    let attr_u64 = |key: &str| {
        athena_attrs
            .and_then(|attrs| attrs.get(key))
            .and_then(Value::as_u64)
    };

    let book_level = attr_u64("book_level")
        .filter(|v| *v > 0)
        .or_else(|| attr_u64("level").filter(|v| *v > 0))
        .unwrap_or_else(|| u64::from(vault.battle_pass_level.max(1)));
    let level = attr_u64("level").filter(|v| *v > 0).unwrap_or(book_level);
    let account_level = attr_u64("accountLevel")
        .unwrap_or(0)
        .max(book_level)
        .max(level)
        .max(u64::from(vault.battle_pass_level))
        .max(1);
    let lifetime_wins = attr_u64("lifetime_wins")
        .or_else(|| attr_u64("wins"))
        .unwrap_or(0);

    let common_core = vault.profiles.get(McpProfileId::CommonCore.as_str());
    let currency_qty = |template_id: &str| {
        common_core
            .and_then(|p| p.items.get(template_id))
            .map(|item| item.quantity.max(0))
            .unwrap_or(0)
    };
    let mtx_purchased = vault.vbucks.max(0);
    let mtx_giveaway = currency_qty(CURRENCY_MTX_GIVEAWAY);
    let mtx_complimentary = currency_qty(CURRENCY_MTX_COMPLIMENTARY);

    FounderAccountStats {
        account_level,
        lifetime_wins,
        book_level,
        mtx_purchased,
        mtx_giveaway,
        mtx_complimentary,
    }
}

#[cfg(test)]
fn currency_item(template_id: &str, quantity: i64) -> McpItem {
    McpItem {
        template_id: template_id.to_string(),
        attributes: json!({ "platform": "Shared" }),
        quantity,
    }
}

#[cfg(test)]
fn ensure_stats_attributes(profile: &mut McpProfile, stats: &FounderAccountStats) -> bool {
    let Some(attrs) = profile.stats.get_mut("attributes").and_then(Value::as_object_mut) else {
        return false;
    };
    let mut changed = false;
    let mut set_u64 = |key: &str, value: u64| {
        if attrs.get(key).and_then(Value::as_u64) != Some(value) {
            attrs.insert(key.to_string(), json!(value));
            changed = true;
        }
    };
    set_u64("accountLevel", stats.account_level);
    set_u64("lifetime_wins", stats.lifetime_wins);
    set_u64("book_level", stats.book_level);
    changed
}

/// Idempotent startup migration/backfill. Pins `athena.created` to
/// `2017-09-12T00:00:00.000Z` and `common_core.created` to
/// `2017-07-25T00:00:00.000Z`, and fills milestone stats and V-Bucks balances.
/// Returns true when the vault changed.
#[cfg(test)]
pub fn normalize_account_milestones(vault: &mut AccountVault) -> bool {
    let now = Utc::now();
    let mut changed = false;

    for (profile_id, milestone) in [
        (McpProfileId::Athena, athena_created_milestone()),
        (McpProfileId::CommonCore, common_core_created_milestone()),
    ] {
        if let Some(profile) = vault.profiles.get_mut(profile_id.as_str()) {
            if profile.created != milestone {
                profile.created = milestone;
                profile.rvn = profile.rvn.saturating_add(1);
                profile.command_revision = profile.command_revision.saturating_add(1);
                profile.updated = now;
                changed = true;
            }
        }
    }

    let stats = founder_account_stats(vault);

    if let Some(athena) = vault.profiles.get_mut(McpProfileId::Athena.as_str()) {
        if ensure_stats_attributes(athena, &stats) {
            changed = true;
        }
    }

    if let Some(common_core) = vault.profiles.get_mut(McpProfileId::CommonCore.as_str()) {
        let mut cc_changed = ensure_stats_attributes(common_core, &stats);

        match common_core.items.get_mut(CURRENCY_MTX_PURCHASED) {
            Some(item) => {
                if item.quantity != stats.mtx_purchased {
                    item.quantity = stats.mtx_purchased;
                    cc_changed = true;
                }
            }
            None => {
                common_core.items.insert(
                    CURRENCY_MTX_PURCHASED.to_string(),
                    currency_item(CURRENCY_MTX_PURCHASED, stats.mtx_purchased),
                );
                cc_changed = true;
            }
        }
        for (template_id, quantity) in [
            (CURRENCY_MTX_GIVEAWAY, stats.mtx_giveaway),
            (CURRENCY_MTX_COMPLIMENTARY, stats.mtx_complimentary),
        ] {
            if !common_core.items.contains_key(template_id) {
                common_core
                    .items
                    .insert(template_id.to_string(), currency_item(template_id, quantity));
                cc_changed = true;
            }
        }

        if cc_changed {
            common_core.rvn = common_core.rvn.saturating_add(1);
            common_core.command_revision = common_core.command_revision.saturating_add(1);
            common_core.updated = now;
            changed = true;
        }
    }

    changed
}

#[cfg(test)]
fn upsert_currency_item_json(items: &mut Map<String, Value>, template_id: &str, quantity: i64) {
    match items.get_mut(template_id).and_then(Value::as_object_mut) {
        Some(item) => {
            item.insert("quantity".to_string(), json!(quantity));
            if !item.contains_key("templateId") {
                item.insert("templateId".to_string(), json!(template_id));
            }
        }
        None => {
            items.insert(
                template_id.to_string(),
                json!({
                    "templateId": template_id,
                    "attributes": { "platform": "Shared" },
                    "quantity": quantity
                }),
            );
        }
    }
}

/// Force exact Founder milestone fields onto a serialized `QueryProfile` profile.
#[cfg(test)]
pub fn apply_query_profile_overrides(
    profile_json: &mut Value,
    vault: &AccountVault,
    profile_id: McpProfileId,
) {
    let stats = founder_account_stats(vault);
    match profile_id {
        McpProfileId::Athena => {
            profile_json["created"] = json!(ATHENA_CREATED_MILESTONE_ISO);
        }
        McpProfileId::CommonCore => {
            profile_json["created"] = json!(COMMON_CORE_CREATED_MILESTONE_ISO);
            if let Some(items) = profile_json.get_mut("items").and_then(Value::as_object_mut) {
                upsert_currency_item_json(items, CURRENCY_MTX_PURCHASED, stats.mtx_purchased);
                upsert_currency_item_json(items, CURRENCY_MTX_GIVEAWAY, stats.mtx_giveaway);
                upsert_currency_item_json(
                    items,
                    CURRENCY_MTX_COMPLIMENTARY,
                    stats.mtx_complimentary,
                );
            }
        }
        _ => return,
    }

    let stats_attrs = json!({
        "accountLevel": stats.account_level,
        "lifetime_wins": stats.lifetime_wins,
        "book_level": stats.book_level
    });
    if let Some(attrs) = profile_json
        .get_mut("stats")
        .and_then(|s| s.get_mut("attributes"))
        .and_then(Value::as_object_mut)
    {
        attrs.insert("accountLevel".to_string(), json!(stats.account_level));
        attrs.insert("lifetime_wins".to_string(), json!(stats.lifetime_wins));
        attrs.insert("book_level".to_string(), json!(stats.book_level));
    } else if let Some(stats_obj) = profile_json
        .get_mut("stats")
        .and_then(Value::as_object_mut)
    {
        stats_obj.insert("attributes".to_string(), stats_attrs);
    }
}

/// Serialize a profile for `QueryProfile` with exact milestone timestamps,
/// account stats and V-Bucks balances applied.
#[cfg(test)]
pub fn profile_for_query_response(vault: &AccountVault, profile: &McpProfile) -> Value {
    let mut value = serde_json::to_value(profile).unwrap_or_else(|_| json!({}));
    if let Some(profile_id) = McpProfileId::parse(&profile.profile_id) {
        apply_query_profile_overrides(&mut value, vault, profile_id);
    }
    value
}

/// Compress with raw DEFLATE (`flate2::write::DeflateEncoder`, no zlib header)
/// and encode with URL-safe Base64 without padding.
pub fn encode_for_fortnite_gg(payload: &str) -> Result<String, String> {
    let mut encoder = DeflateEncoder::new(Vec::new(), Compression::default());
    encoder
        .write_all(payload.as_bytes())
        .map_err(|e| format!("DEFLATE encode failed: {e}"))?;
    let compressed = encoder
        .finish()
        .map_err(|e| format!("DEFLATE finish failed: {e}"))?;
    Ok(URL_SAFE_NO_PAD.encode(compressed))
}

/// Reverse of [`encode_for_fortnite_gg`]: Base64URL decode + raw DEFLATE decode.
#[allow(dead_code)]
pub fn decode_from_fortnite_gg(encoded: &str) -> Result<String, String> {
    use flate2::read::DeflateDecoder;
    use std::io::Read;

    let compressed = URL_SAFE_NO_PAD
        .decode(encoded.trim())
        .map_err(|e| format!("Invalid Base64URL payload: {e}"))?;
    let mut decoder = DeflateDecoder::new(compressed.as_slice());
    let mut out = String::new();
    decoder
        .read_to_string(&mut out)
        .map_err(|e| format!("Invalid raw DEFLATE payload: {e}"))?;
    Ok(out)
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
#[allow(dead_code)]
pub struct DecodedFnggPayload {
    pub created: String,
    pub vbucks: Option<i64>,
    pub account_level: Option<u64>,
    pub lifetime_wins: Option<u64>,
    pub book_level: Option<u64>,
    pub display_name: Option<String>,
    pub item_ids: Vec<u64>,
}

/// Decode a locker payload back into account metadata and absolute item ids.
#[allow(dead_code)]
pub fn decode_fngg_payload(encoded: &str) -> Result<DecodedFnggPayload, String> {
    let plain = decode_from_fortnite_gg(encoded)?;
    let mut parts = plain.split(',');
    let created = parts.next().unwrap_or("").trim().to_string();
    if created.is_empty() {
        return Err("Fortnite.gg payload is missing the created timestamp".to_string());
    }
    let mut decoded = DecodedFnggPayload {
        created,
        ..Default::default()
    };
    let mut current_id: u64 = 0;
    for token in parts {
        let trimmed = token.trim();
        if trimmed.is_empty() {
            continue;
        }
        if let Some((key, value)) = trimmed.split_once('=') {
            match key {
                "vb" => decoded.vbucks = value.parse().ok(),
                "al" => decoded.account_level = value.parse().ok(),
                "lw" => decoded.lifetime_wins = value.parse().ok(),
                "bl" => decoded.book_level = value.parse().ok(),
                "nm" => decoded.display_name = Some(value.to_string()),
                _ => {}
            }
        } else if let Ok(delta) = trimmed.parse::<u64>() {
            current_id = current_id.saturating_add(delta);
            if current_id > 0 {
                decoded.item_ids.push(current_id);
            }
        }
    }
    Ok(decoded)
}

/// Unused colour-variant "The Umbrella" test gliders (Ranker bronze/silver/gold/platinum).
/// They are not real released cosmetics, so they are left out of Fortnite.gg exports.
const EXCLUDED_FNGG_BARE_IDS: &[&str] = &[
    "umbrella_bronze",
    "umbrella_silver",
    "umbrella_gold",
    "umbrella_platinum",
];

/// Save the World "Search for Survivors" creator banners (2017).
/// A player chose one commander and got only that commander's banner.
/// Drop the creator banners and keep only the Unreal Engine banner
/// (`InfluencerBanner38`).
const KEPT_STW_COMMANDER_BANNERS: &[&str] = &["influencerbanner38"];

fn is_excluded_fngg_template(template_id: &str) -> bool {
    let bare = template_id
        .split(':')
        .last()
        .unwrap_or(template_id)
        .trim()
        .to_ascii_lowercase();
    if EXCLUDED_FNGG_BARE_IDS.contains(&bare.as_str()) {
        return true;
    }
    let is_creator_banner = bare.strip_prefix("influencerbanner").is_some_and(|n| {
        !n.is_empty() && n.bytes().all(|b| b.is_ascii_digit())
    });
    is_creator_banner && !KEPT_STW_COMMANDER_BANNERS.contains(&bare.as_str())
}

/// Real cosmetic item keys that happen to contain "pack" (for example
/// `character_pinetrimpack` = MrSavage outfit, `backpack_zoneolive_pack` =
/// Legolas' Quiver). They are items, not bundles.
const FNGG_ITEM_PACK_PREFIXES: &[&str] = &[
    "backpack_",
    "banner_",
    "character_",
    "pickaxe_",
    "spray_",
    "loadingscreen_",
    "wrap_",
    "emoticon_",
    "companion_",
    "eid_",
    "sid_",
    "shoes_",
    "glider_",
    "trails_",
    "bid_",
    "cid_",
    "vehicle",
    "carskin_",
    "wheel_",
    "sparks_",
    "musicpack_",
    "lsid_",
    "jido_",
    "bean_",
    "bannertoken_",
    "petcarrier_",
    "petid_",
];

/// Fortnite.gg recognizes bundles/packs as a separate locker category. In its
/// item map, bundle keys contain "bundle" (`darkminionbundle`, `_bundle`,
/// `bundle_*`), start with `pack_` or end with `pack` (`galaxypack`,
/// `*leveluppack`), while LEGO building props (`jbpid_*`) and items listed in
/// `FNGG_ITEM_PACK_PREFIXES` are normal cosmetics.
fn is_fortnite_gg_bundle_key(raw_key: &str) -> bool {
    let key = raw_key.trim().to_ascii_lowercase();
    if key.is_empty() || key.starts_with("jbpid_") {
        return false;
    }
    let looks_like_bundle =
        key.contains("bundle") || key.starts_with("pack_") || key.ends_with("pack");
    if !looks_like_bundle {
        return false;
    }
    if key.ends_with("pack")
        && FNGG_ITEM_PACK_PREFIXES
            .iter()
            .any(|prefix| key.starts_with(prefix))
    {
        return false;
    }
    true
}

fn is_placeholder_set_name(name: &str) -> bool {
    let Some(rest) = name.strip_prefix("set_") else {
        return false;
    };
    let Some((num, suffix)) = rest.split_once('_') else {
        return false;
    };
    !num.is_empty()
        && num.bytes().all(|b| b.is_ascii_digit())
        && suffix.len() == 2
        && suffix.bytes().all(|b| b.is_ascii_alphabetic())
}

fn has_word(name: &str, word: &str) -> bool {
    name.split(|c: char| !c.is_ascii_alphanumeric())
        .any(|token| token == word)
}

fn is_placeholder_cosmetic_id(id: &str) -> bool {
    if let Some(rest) = id.strip_prefix("cid_") {
        if let Some((num, _)) = rest.split_once('_') {
            if num.len() == 3 {
                if let Ok(n) = num.parse::<u32>() {
                    if (1..=8).contains(&n)
                        || (556..=563).contains(&n)
                        || (873..=882).contains(&n)
                    {
                        return true;
                    }
                }
            }
        }
    }
    if let Some(rest) = id.strip_prefix("cid_a_2") {
        let bytes = rest.as_bytes();
        if bytes.len() > 2 && bytes[0].is_ascii_digit() && bytes[1].is_ascii_digit() {
            let n = u32::from(bytes[0] - b'0') * 10 + u32::from(bytes[1] - b'0');
            if (72..=85).contains(&n) && rest[2..].starts_with("_athena_commando_") {
                return true;
            }
        }
    }
    id.contains("rebirthdefault")
        || id.starts_with("cid_creative_mannequin_")
        || id.starts_with("cid_mannequin_")
        || id.starts_with("cid_recruit_")
        || id == "cid_defaultoutfit"
}

/// Mirrors `isFortniteGgExportableCosmetic` in `server/lockerChecker.ts`.
fn is_fngg_exportable_meta_value(id_key: &str, value: &Value) -> bool {
    if value.get("isReleased").and_then(Value::as_bool) != Some(true) {
        return false;
    }
    let id = value
        .get("id")
        .and_then(Value::as_str)
        .unwrap_or(id_key)
        .trim()
        .to_ascii_lowercase();
    let name = value
        .get("name")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase();
    if name.is_empty() || name == id {
        return false;
    }
    const EXACT: &[&str] = &[
        "tbd",
        "placeholder",
        "null",
        "none",
        "npc",
        "test",
        "unnamed",
        "unknown",
        "banner",
        "blank",
        "default",
        "default outfit",
        "recruit",
    ];
    if EXACT.contains(&name.as_str())
        || name.starts_with("recruit (")
        || is_placeholder_set_name(&name)
        || ["tbd", "placeholder", "unreleased"]
            .iter()
            .any(|word| has_word(&name, word))
    {
        return false;
    }
    !is_placeholder_cosmetic_id(&id)
}

/// Swept unreleased cosmetics and Fortnite.gg bundle keys from
/// `data/fngg_unreleased.json` (Fortnite.gg leaks list, Osirion upcoming API,
/// fnbr.co upcoming list and a release-date cross-check).
#[derive(Default)]
pub struct FnggUnreleased {
    pub item_ids: HashSet<String>,
    pub bundle_keys: HashSet<String>,
}

/// Loads the swept unreleased lists. Missing or invalid file yields empty sets.
pub fn load_fngg_unreleased() -> FnggUnreleased {
    let path = std::env::var("PROJECTR_FNGG_UNRELEASED")
        .ok()
        .map(|p| p.trim().to_string())
        .filter(|p| !p.is_empty())
        .unwrap_or_else(|| FNGG_UNRELEASED_PATH.to_string());
    let mut out = FnggUnreleased::default();
    let Ok(raw) = fs::read_to_string(path) else {
        return out;
    };
    let Ok(root) = serde_json::from_str::<Value>(&raw) else {
        return out;
    };
    if let Some(list) = root.get("itemIds").and_then(Value::as_array) {
        for value in list {
            if let Some(id) = value.as_str() {
                let id = id.trim().to_ascii_lowercase();
                if !id.is_empty() {
                    out.item_ids.insert(id);
                }
            }
        }
    }
    if let Some(list) = root.get("bundleKeys").and_then(Value::as_array) {
        for value in list {
            if let Some(key) = value.as_str() {
                let key = key.trim().to_ascii_lowercase();
                if !key.is_empty() {
                    out.bundle_keys.insert(key);
                }
            }
        }
    }
    out
}

fn filter_fngg_unreleased_allowlist(allow: &mut HashSet<String>, unreleased: &FnggUnreleased) {
    if !unreleased.item_ids.is_empty() {
        allow.retain(|id| !unreleased.item_ids.contains(id));
    }
}

/// Bare lowercase ids of officially released, non-placeholder cosmetics from
/// the portal metadata index, without swept unreleased entries. Returns `None`
/// when the index is missing or empty.
pub fn load_fngg_export_allowlist() -> Option<HashSet<String>> {
    let path = std::env::var("PROJECTR_COSMETIC_META_INDEX")
        .ok()
        .map(|p| p.trim().to_string())
        .filter(|p| !p.is_empty())
        .unwrap_or_else(|| FNGG_META_INDEX_PATH.to_string());
    let raw = fs::read_to_string(path).ok()?;
    let root: Value = serde_json::from_str(&raw).ok()?;
    let items = root.get("itemsById")?.as_object()?;
    let mut allow = HashSet::new();
    for (key, value) in items {
        if is_fngg_exportable_meta_value(key, value) {
            allow.insert(key.trim().to_ascii_lowercase());
        }
    }
    let unreleased = load_fngg_unreleased();
    filter_fngg_unreleased_allowlist(&mut allow, &unreleased);
    if allow.is_empty() {
        None
    } else {
        Some(allow)
    }
}

fn is_common_core_export_candidate(template_id: &str, prefix: &str) -> bool {
    if ATHENA_EXPORT_PREFIXES.contains(&prefix) || COMMON_CORE_TOKEN_PREFIXES.contains(&prefix) {
        return true;
    }
    template_id.to_ascii_lowercase().contains("founder")
}

fn lookup_fngg_numeric_id(map: &FnggItemMap, template_id: &str) -> Option<u64> {
    let bare = template_id
        .split(':')
        .last()
        .unwrap_or(template_id)
        .trim()
        .to_ascii_lowercase();
    if bare.is_empty() {
        return None;
    }

    let parse = |key: &str| -> Option<u64> {
        let raw = map.get(key)?;
        let parsed = raw.trim().parse::<u64>().ok()?;
        if parsed > 0 {
            Some(parsed)
        } else {
            None
        }
    };

    if let Some(id) = parse(&bare) {
        return Some(id);
    }
    // LEGO outfit styles (`JunoOutfitStyle:JIDO_...`) use Fortnite.gg keys
    // without the `jido_` / `jid_` prefix (for example `character_accentwall`).
    for prefix in ["jido_", "jid_"] {
        if let Some(stripped) = bare.strip_prefix(prefix) {
            if let Some(id) = parse(stripped) {
                return Some(id);
            }
        }
    }
    let alias = resolve_legacy_alias(&bare);
    if alias != bare {
        if let Some(id) = parse(alias) {
            return Some(id);
        }
    }
    for (legacy, canonical) in EXTRA_FNGG_ALIASES {
        if bare == *legacy {
            if let Some(id) = parse(canonical) {
                return Some(id);
            }
        }
    }
    None
}

fn sanitize_name_token(raw: &str) -> String {
    let cleaned: String = raw
        .trim()
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || matches!(c, '_' | '-' | '.') {
                c
            } else {
                '_'
            }
        })
        .take(32)
        .collect();
    if cleaned.trim_matches('_').is_empty() {
        "ProjectRUser".to_string()
    } else {
        cleaned
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FnggLockerExport {
    pub ok: bool,
    pub account_id: String,
    pub display_name: String,
    pub url: String,
    pub created: String,
    pub vbucks: i64,
    pub account_level: u64,
    pub lifetime_wins: u64,
    pub book_level: u64,
    pub exported_count: usize,
    pub bundle_count: usize,
    pub unmapped_count: usize,
    pub custom_count: usize,
    pub total_owned: usize,
}

/// Merge items from the portal's `athena.json` into `vault` (additive).
/// Returns the number of imported items.
#[allow(dead_code)]
pub fn merge_portal_athena_json(vault: &mut AccountVault, root: &Value) -> usize {
    crate::legacy_importer::import_legacy_values(vault, Some(root), None)
        .map(|report| report.imported_items)
        .unwrap_or(0)
}

/// Clone `vault` and replace its athena locker from the portal locker file
/// (`ProjectR_Data/athena.json`) when present. The clone then reflects the
/// exact Unlock All / My Locker / competitive locker served by the portal.
/// The stored backend vault is never changed.
pub fn merged_vault_with_portal_locker(vault: &AccountVault) -> AccountVault {
    let mut merged = vault.clone();
    let path = std::env::var("PROJECTR_PORTAL_ATHENA_JSON")
        .ok()
        .map(|p| p.trim().to_string())
        .filter(|p| !p.is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from(PORTAL_ATHENA_JSON_PATH));
    if let Ok(raw) = fs::read_to_string(&path) {
        if let Ok(root) = serde_json::from_str::<Value>(&raw) {
            if let Err(err) = crate::legacy_importer::replace_athena_from_athena_json(&mut merged, &root) {
                eprintln!("[fngg] Could not read portal athena.json for card/export: {err}");
            }
        }
    }
    merged
}

/// Build the full Fortnite.gg locker export (URL + counts + metadata).
pub fn build_fngg_link(
    vault: &AccountVault,
    map: &FnggItemMap,
    allowlist: &HashSet<String>,
    unreleased: &FnggUnreleased,
) -> Result<FnggLockerExport, String> {
    let mut exported_ids: BTreeSet<u64> = BTreeSet::new();
    let mut unmapped = 0usize;
    let mut total_owned = 0usize;

    if let Some(athena) = vault.profiles.get(McpProfileId::Athena.as_str()) {
        for item in athena.items.values() {
            // Export every owned `athena` cosmetic that Fortnite.gg knows:
            // outfits, LEGO styles/builds, racing, festival, banners, companions, ...
            let Some((prefix, _)) = item.template_id.split_once(':') else {
                continue;
            };
            // The locker container is not a cosmetic item.
            if prefix == "CosmeticLocker" {
                continue;
            }
            if is_excluded_fngg_template(&item.template_id) {
                continue;
            }
            total_owned += 1;
            let bare = item
                .template_id
                .split(':')
                .last()
                .unwrap_or("")
                .trim()
                .to_ascii_lowercase();
            // Fortnite.gg shows officially released items, except TBD/placeholder entries.
            if !allowlist.contains(&bare) {
                continue;
            }
            match lookup_fngg_numeric_id(map, &item.template_id) {
                Some(id) => {
                    exported_ids.insert(id);
                }
                None => unmapped += 1,
            }
        }
    }

    if let Some(common_core) = vault.profiles.get(McpProfileId::CommonCore.as_str()) {
        for item in common_core.items.values() {
            let Some((prefix, _)) = item.template_id.split_once(':') else {
                continue;
            };
            if prefix == "Currency" || prefix == "AccountResource" {
                continue;
            }
            if !is_common_core_export_candidate(&item.template_id, prefix) {
                continue;
            }
            if is_excluded_fngg_template(&item.template_id) {
                continue;
            }
            total_owned += 1;
            let bare = item
                .template_id
                .split(':')
                .last()
                .unwrap_or("")
                .trim()
                .to_ascii_lowercase();
            if !allowlist.contains(&bare) {
                continue;
            }
            match lookup_fngg_numeric_id(map, &item.template_id) {
                Some(id) => {
                    exported_ids.insert(id);
                }
                None => unmapped += 1,
            }
        }
    }

    // Built-in (ParentAttached) emotes stay hidden in the locker profile, but
    // Fortnite.gg lists them as separate collectible items. Add every released
    // built-in emote back to the export.
    for (key, value) in map {
        let key_lower = key.trim().to_ascii_lowercase();
        if !crate::locker_checker::is_parent_attached_built_in_emote(&key_lower) {
            continue;
        }
        if !allowlist.contains(&key_lower) {
            continue;
        }
        let Ok(id) = value.trim().parse::<u64>() else {
            continue;
        };
        if id == 0 {
            continue;
        }
        if exported_ids.insert(id) {
            total_owned += 1;
        }
    }

    let item_count = exported_ids.len();

    // Add every bundle/pack that Fortnite.gg supports (its map keys); ids that
    // are already owned cosmetics are not counted twice.
    let mut bundle_count = 0usize;
    for (key, value) in map {
        if !is_fortnite_gg_bundle_key(key)
            || unreleased
                .bundle_keys
                .contains(&key.trim().to_ascii_lowercase())
        {
            continue;
        }
        let Ok(id) = value.trim().parse::<u64>() else {
            continue;
        };
        if id == 0 {
            continue;
        }
        if exported_ids.insert(id) {
            bundle_count += 1;
        }
    }

    let stats = founder_account_stats(vault);
    let created = ATHENA_CREATED_MILESTONE_ISO.to_string();
    let mut tokens: Vec<String> = Vec::with_capacity(6 + exported_ids.len());
    tokens.push(created.clone());
    tokens.push(format!("vb={}", stats.vbucks_total()));
    tokens.push(format!("al={}", stats.account_level));
    tokens.push(format!("lw={}", stats.lifetime_wins));
    tokens.push(format!("bl={}", stats.book_level));
    tokens.push(format!("nm={}", sanitize_name_token(&vault.display_name)));

    let mut previous: u64 = 0;
    for (index, id) in exported_ids.iter().enumerate() {
        let delta = if index == 0 { *id } else { *id - previous };
        tokens.push(delta.to_string());
        previous = *id;
    }

    let payload = tokens.join(",");
    let encoded = encode_for_fortnite_gg(&payload)?;
    let url = format!("{FORTNITE_GG_LOCKER_URL_PREFIX}{encoded}");

    Ok(FnggLockerExport {
        ok: true,
        account_id: vault.account_id.clone(),
        display_name: vault.display_name.clone(),
        url,
        created,
        vbucks: stats.vbucks_total(),
        account_level: stats.account_level,
        lifetime_wins: stats.lifetime_wins,
        book_level: stats.book_level,
        exported_count: item_count,
        bundle_count,
        unmapped_count: unmapped,
        custom_count: unmapped,
        total_owned,
    })
}

// ---------------------------------------------------------------------------
// Standalone Fortnite.GG Locker Connector (Module B)
// ---------------------------------------------------------------------------
//
// Everything below is isolated in `project-r-backend/src/connectors/fngg.rs`.
// It does not call or depend on Raika or on the locker PNG renderer.

use project_r_shared::{
    build_fngg_shareable_json, extract_fngg_locker_payload, fngg_template_prefix_for_bare_id,
    is_template_compatible_with_build, normalize_fngg_template_id, template_category,
    FnggExportResponse, FnggImportRequest, FnggImportSource, VariantSelection,
};

pub const FNGG_MAX_IMPORT_BYTES: usize = 5 * 1024 * 1024;
pub const FNGG_API_COSMETICS_URL: &str = "https://fortnite-api.com/v2/cosmetics?language=en";
pub const FNGG_API_MAPPING_CACHE_PATH: &str = "./data/cache/fngg_api_mapping.json";

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FnggImportApplyOutcome {
    pub imported_count: usize,
    pub duplicate_count: usize,
    pub skipped_incompatible_count: usize,
    pub profile_revision: i64,
    pub category_breakdown: HashMap<String, usize>,
}

/// Cached lookup tables for Fortnite.GG numeric IDs and slugs.
#[derive(Debug, Clone, Default)]
pub struct FnggLookupTables {
    /// Fortnite.GG numeric ID -> full MCP template ID.
    pub numeric: HashMap<String, String>,
    /// Normalized slug/name/bare key -> full MCP template ID.
    pub slugs: HashMap<String, String>,
}

fn normalize_slug(raw: &str) -> String {
    raw.trim()
        .to_ascii_lowercase()
        .chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .collect()
}

impl FnggLookupTables {
    pub fn from_item_map_and_manifest(
        map: &FnggItemMap,
        manifest: &[project_r_shared::AssetManifestEntry],
    ) -> Self {
        let mut tables = Self::default();
        for (bare, numeric) in map {
            let Some(prefix) = fngg_template_prefix_for_bare_id(bare) else {
                // Bundle keys/pack keys are not cosmetic template IDs.
                continue;
            };
            let template_id = format!("{prefix}:{bare}");
            // Several Fortnite.GG numeric IDs map to both a base cosmetic and a
            // bonus variant (for example Midas -> 261). Pick the shortest base
            // key deterministically instead of depending on HashMap iteration.
            let numeric_key = numeric.trim().to_string();
            let prefer_new = match tables.numeric.get(&numeric_key) {
                None => true,
                Some(existing) => {
                    let existing_bare = existing.split_once(':').map(|(_, b)| b).unwrap_or(existing);
                    let rank = |value: &str| {
                        let lower = value.to_ascii_lowercase();
                        let gold_variant = lower.contains("_gold");
                        (gold_variant, value.len(), lower)
                    };
                    rank(bare) < rank(existing_bare)
                }
            };
            if prefer_new {
                tables.numeric.insert(numeric_key, template_id.clone());
            }
            for key in [bare.clone(), normalize_slug(bare)] {
                if !key.is_empty() {
                    tables.slugs.insert(key, template_id.clone());
                }
            }
        }
        for entry in manifest {
            if let Some(numeric) = entry.gg_id.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
                tables
                    .numeric
                    .entry(numeric.to_string())
                    .or_insert_with(|| entry.template_id.clone());
            }
            let bare = entry.bare_id.trim().to_ascii_lowercase();
            if !bare.is_empty() {
                tables.slugs.insert(bare.clone(), entry.template_id.clone());
            }
            let display_slug = normalize_slug(&entry.name);
            if !display_slug.is_empty() {
                tables
                    .slugs
                    .entry(display_slug)
                    .or_insert_with(|| entry.template_id.clone());
            }
            if let Some(gg_id) = entry.gg_id.as_deref() {
                tables
                    .slugs
                    .entry(format!("fngg{}", gg_id.trim()))
                    .or_insert_with(|| entry.template_id.clone());
            }
        }
        // Local catalog seeds keep slug/numeric resolution usable completely offline.
        for seed in crate::catalog::preseeded_cosmetic_catalog() {
            let bare = seed
                .template_id
                .split(':')
                .last()
                .unwrap_or("")
                .to_ascii_lowercase();
            if !bare.is_empty() {
                tables
                    .slugs
                    .insert(bare.clone(), seed.template_id.to_string());
                let compact = normalize_slug(&bare);
                if !compact.is_empty() {
                    tables
                        .slugs
                        .insert(compact, seed.template_id.to_string());
                }
            }
        }
        tables
    }

    /// Add a Fortnite-API cosmetic dump (`data` array with `id` and `name`) to
    /// the slug table. Existing Fortnite.GG numeric mappings always win.
    pub fn merge_fortnite_api_cosmetics(&mut self, root: &Value) {
        let Some(items) = root.get("data").and_then(Value::as_array) else {
            return;
        };
        for item in items {
            let Some(id) = item.get("id").and_then(Value::as_str).map(str::trim) else {
                continue;
            };
            if id.is_empty() {
                continue;
            }
            let Some(prefix) = fngg_template_prefix_for_bare_id(id) else {
                continue;
            };
            let template_id = format!("{prefix}:{}", id.split(':').last().unwrap_or(id));
            let id_slug = normalize_slug(id.split(':').last().unwrap_or(id));
            if !id_slug.is_empty() {
                self.slugs.entry(id_slug).or_insert_with(|| template_id.clone());
            }
            if let Some(name) = item.get("name").and_then(Value::as_str) {
                let name_slug = normalize_slug(name);
                if !name_slug.is_empty() {
                    self.slugs.entry(name_slug).or_insert_with(|| template_id.clone());
                }
            }
        }
    }

    pub fn resolve_token(&self, token: &str) -> Option<String> {
        let trimmed = token.trim().trim_matches('"').trim();
        if trimmed.is_empty() || trimmed.len() > 200 {
            return None;
        }
        if trimmed.bytes().all(|b| b.is_ascii_digit()) {
            if let Some(found) = self.numeric.get(trimmed) {
                return Some(found.clone());
            }
            // Numeric ID without a table entry cannot be classified safely.
            return None;
        }
        if trimmed.contains(':') {
            return normalize_fngg_template_id(trimmed);
        }
        if let Some(found) = self.slugs.get(&trimmed.to_ascii_lowercase()) {
            return Some(found.clone());
        }
        let slug = normalize_slug(trimmed);
        if !slug.is_empty() {
            if let Some(found) = self.slugs.get(&slug) {
                return Some(found.clone());
            }
            if let Some(found) = self.slugs.get(&format!("fngg{slug}")) {
                return Some(found.clone());
            }
        }
        normalize_fngg_template_id(trimmed)
    }
}

/// Load the Fortnite-API mapping cache and refresh it when stale or missing.
/// Failures are non-fatal: callers fall back to the local catalog/bundled map.
pub async fn load_fortnite_api_mapping(client: &reqwest::Client, path: &Path) -> Value {
    if let Ok(raw) = fs::read_to_string(path) {
        if disk_cache_is_fresh(path) {
            if let Ok(value) = serde_json::from_str::<Value>(&raw) {
                if value.get("data").and_then(Value::as_array).is_some() {
                    return value;
                }
            }
        }
    }
    let fetched = async {
        let resp = client
            .get(FNGG_API_COSMETICS_URL)
            .timeout(Duration::from_secs(8))
            .send()
            .await
            .ok()?;
        if !resp.status().is_success() {
            return None;
        }
        resp.json::<Value>().await.ok()
    }
    .await;
    if let Some(value) = fetched {
        if value.get("data").and_then(Value::as_array).is_some() {
            if let Some(parent) = path.parent() {
                let _ = fs::create_dir_all(parent);
            }
            if let Ok(serialized) = serde_json::to_string(&value) {
                let _ = fs::write(path, serialized);
            }
            return value;
        }
    }
    fs::read_to_string(path)
        .ok()
        .and_then(|raw| serde_json::from_str::<Value>(&raw).ok())
        .unwrap_or_else(|| json!({ "data": [] }))
}

/// Recursively extract candidate Fortnite.GG IDs from a JSON dump.
pub fn extract_fngg_tokens_from_json(payload: &Value) -> Vec<String> {
    let mut tokens = Vec::new();
    let mut seen = HashSet::new();
    collect_fngg_tokens(payload, &mut tokens, &mut seen, false);
    tokens
}

fn push_token(token: String, tokens: &mut Vec<String>, seen: &mut HashSet<String>) {
    let clean = token.trim().trim_matches('"').trim().to_string();
    if !clean.is_empty() && clean.len() <= 200 && seen.insert(clean.clone()) {
        tokens.push(clean);
    }
}

fn collect_fngg_tokens(
    value: &Value,
    tokens: &mut Vec<String>,
    seen: &mut HashSet<String>,
    in_id_collection: bool,
) {
    match value {
        Value::String(s) => {
            let trimmed = s.trim();
            if trimmed.starts_with("http://") || trimmed.starts_with("https://") || trimmed.contains("fortnite.gg") {
                if let Some(payload) = extract_fngg_locker_payload(trimmed) {
                    push_token(payload, tokens, seen);
                }
                return;
            }
            if in_id_collection || trimmed.contains(':') || fngg_template_prefix_for_bare_id(trimmed).is_some() {
                push_token(trimmed.to_string(), tokens, seen);
            } else if trimmed.bytes().all(|b| b.is_ascii_digit()) && !trimmed.is_empty() {
                push_token(trimmed.to_string(), tokens, seen);
            }
        }
        Value::Number(n) => {
            if in_id_collection {
                if let Some(u) = n.as_u64() {
                    if u > 0 {
                        push_token(u.to_string(), tokens, seen);
                    }
                }
            }
        }
        Value::Array(arr) => {
            for item in arr {
                collect_fngg_tokens(item, tokens, seen, in_id_collection);
            }
        }
        Value::Object(map) => {
            for (key, item) in map {
                let lower = key.to_ascii_lowercase();
                let id_key = matches!(
                    lower.as_str(),
                    "items"
                        | "ids"
                        | "item_ids"
                        | "itemids"
                        | "cosmetic_ids"
                        | "cosmeticids"
                        | "template_ids"
                        | "templateids"
                        | "fngg_ids"
                        | "fnggids"
                        | "locker"
                        | "cosmetics"
                        | "owned"
                        | "outfits"
                        | "backblings"
                        | "pickaxes"
                        | "gliders"
                        | "emotes"
                        | "wraps"
                        | "contrails"
                        | "kicks"
                );
                // `templateId` / `id` on an individual item object.
                if matches!(lower.as_str(), "templateid" | "fngg_id" | "fnggid") {
                    if let Some(s) = item.as_str() {
                        push_token(s.to_string(), tokens, seen);
                    }
                }
                collect_fngg_tokens(item, tokens, seen, in_id_collection || id_key);
            }
        }
        _ => {}
    }
}

fn tokens_from_locker_url(url: &str) -> Result<Vec<String>, String> {
    let payload = extract_fngg_locker_payload(url)
        .ok_or_else(|| "Fortnite.GG locker URL does not contain an items payload.".to_string())?;
    // 1) URL-safe Base64 + raw DEFLATE (Fortnite.GG's native format).
    if let Ok(decoded) = decode_fngg_payload(&payload) {
        return Ok(decoded.item_ids.into_iter().map(|id| id.to_string()).collect());
    }
    // 2) Base64 with padding fallback.
    if let Ok(decoded) = decode_from_fortnite_gg(&format!("{payload}=")) {
        let mut tokens = Vec::new();
        for part in decoded.split(',') {
            let part = part.trim();
            if !part.is_empty() && part.bytes().all(|b| b.is_ascii_digit()) {
                tokens.push(part.to_string());
            }
        }
        if !tokens.is_empty() {
            return Ok(tokens);
        }
    }
    // 3) Plain comma-separated numeric list fallback.
    if payload.contains(',') {
        let tokens: Vec<String> = payload
            .split(|c: char| c == ',' || c == ' ')
            .map(str::trim)
            .filter(|s| !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit()))
            .map(str::to_string)
            .collect();
        if !tokens.is_empty() {
            return Ok(tokens);
        }
    }
    Err("Could not decode Fortnite.GG locker URL payload.".to_string())
}

/// Pure parse + normalize step for Module B. Resolves numeric/slug IDs through
/// `tables` and returns deduplicated MCP template IDs.
pub fn extract_fngg_template_ids(
    request: &FnggImportRequest,
    tables: &FnggLookupTables,
) -> Result<Vec<String>, String> {
    let tokens: Vec<String> = match &request.source {
        FnggImportSource::LockerUrl { url } => tokens_from_locker_url(url)?,
        FnggImportSource::CosmeticIds { ids } => ids
            .iter()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .collect(),
        FnggImportSource::FnggJson { payload } => {
            let byte_len = serde_json::to_vec(payload)
                .map_err(|_| "Fortnite.GG JSON payload could not be serialized.".to_string())?
                .len();
            if byte_len > FNGG_MAX_IMPORT_BYTES {
                return Err("Fortnite.GG JSON payload exceeds the 5 MB limit.".to_string());
            }
            extract_fngg_tokens_from_json(payload)
        }
    };
    if tokens.is_empty() {
        return Err("No Fortnite.GG cosmetic IDs or locker payload were found.".to_string());
    }
    let mut out = Vec::new();
    let mut seen = HashSet::new();
    let mut encoded_payloads: Vec<String> = Vec::new();
    for token in tokens {
        // A JSON dump may include an encoded Fortnite.GG URL payload as a token.
        if !token.contains(':')
            && !token.bytes().all(|b| b.is_ascii_digit())
            && fngg_template_prefix_for_bare_id(&token).is_none()
            && token.len() > 24
        {
            if let Ok(decoded) = decode_fngg_payload(&token) {
                encoded_payloads.extend(decoded.item_ids.into_iter().map(|id| id.to_string()));
                continue;
            }
        }
        if let Some(template_id) = tables.resolve_token(&token) {
            if seen.insert(template_id.clone()) {
                out.push(template_id);
            }
        }
    }
    for token in encoded_payloads {
        if let Some(template_id) = tables.resolve_token(&token) {
            if seen.insert(template_id.clone()) {
                out.push(template_id);
            }
        }
    }
    if out.is_empty() {
        return Err("No Fortnite.GG IDs could be mapped to Project R cosmetics.".to_string());
    }
    Ok(out)
}

/// Apply normalized Fortnite.GG template IDs atomically inside the caller's
/// `VaultStore::mutate_account` transaction.
pub fn apply_fngg_import_to_vault<F>(
    vault: &mut AccountVault,
    extracted: Vec<String>,
    req: &FnggImportRequest,
    mut variants_for: F,
) -> Result<FnggImportApplyOutcome, String>
where
    F: FnMut(&str) -> Vec<VariantSelection>,
{
    let mut candidates: Vec<String> = Vec::new();
    let mut skipped_incompatible_count = 0usize;
    let mut seen = HashSet::new();
    for template_id in extracted {
        let tid = template_id.trim();
        if tid.is_empty() || !seen.insert(tid.to_string()) {
            continue;
        }
        if crate::exclusivity::is_removed(tid) {
            continue;
        }
        if !is_template_compatible_with_build(tid, req.target_build.as_deref()) {
            skipped_incompatible_count += 1;
            continue;
        }
        candidates.push(tid.to_string());
    }

    let athena = vault
        .profiles
        .get_mut("athena")
        .ok_or_else(|| "athena profile missing".to_string())?;

    let mut cleared = false;
    if req.overwrite {
        let before = athena.items.len();
        athena.items.retain(|key, item| {
            key.starts_with("CosmeticLocker:")
                || item.template_id.starts_with("CosmeticLocker:")
                || key.starts_with("Currency:")
                || item.template_id.starts_with("Currency:")
        });
        cleared = athena.items.len() != before;
    }

    let mut imported_count = 0usize;
    let mut duplicate_count = 0usize;
    let mut category_breakdown: HashMap<String, usize> = HashMap::new();
    for template_id in candidates {
        if crate::shop_ai::items_contain_template(&athena.items, &template_id) {
            duplicate_count += 1;
            continue;
        }
        let variants = if req.grant_variants {
            variants_for(&template_id)
        } else {
            Vec::new()
        };
        let attributes = json!({
            "max_level_bonus": 0,
            "level": 1,
            "item_seen": true,
            "xp": 0,
            "variants": variants,
            "favorite": false,
        });
        athena.items.insert(
            Uuid::new_v4().to_string(),
            McpItem {
                template_id: template_id.clone(),
                attributes,
                quantity: 1,
            },
        );
        imported_count += 1;
        let category = template_category(&template_id).to_string();
        *category_breakdown.entry(category).or_insert(0) += 1;
    }

    if imported_count > 0 || cleared {
        athena.rvn += 1;
        athena.command_revision += 1;
        athena.updated = Utc::now();
    }

    Ok(FnggImportApplyOutcome {
        imported_count,
        duplicate_count,
        skipped_incompatible_count,
        profile_revision: athena.rvn as i64,
        category_breakdown,
    })
}

fn encode_fngg_locker_url(vault: &AccountVault, ids: &BTreeSet<u64>) -> Result<String, String> {
    let stats = founder_account_stats(vault);
    let mut tokens: Vec<String> = Vec::with_capacity(6 + ids.len());
    tokens.push(ATHENA_CREATED_MILESTONE_ISO.to_string());
    tokens.push(format!("vb={}", stats.vbucks_total()));
    tokens.push(format!("al={}", stats.account_level));
    tokens.push(format!("lw={}", stats.lifetime_wins));
    tokens.push(format!("bl={}", stats.book_level));
    tokens.push(format!("nm={}", sanitize_name_token(&vault.display_name)));
    let mut previous = 0u64;
    for (index, id) in ids.iter().enumerate() {
        let delta = if index == 0 { *id } else { *id - previous };
        tokens.push(delta.to_string());
        previous = *id;
    }
    let encoded = encode_for_fortnite_gg(&tokens.join(","))?;
    Ok(format!("{FORTNITE_GG_LOCKER_URL_PREFIX}{encoded}"))
}

/// Build the Module B export DTO from the player's native Project R `athena`
/// profile. `allowlist` is optional so offline/local catalogs still export.
pub fn build_fngg_export_response(
    vault: &AccountVault,
    map: &FnggItemMap,
    allowlist: Option<&HashSet<String>>,
) -> Result<FnggExportResponse, String> {
    let mut fngg_ids = BTreeSet::new();
    let mut item_rows: Vec<Value> = Vec::new();
    let mut seen_templates = HashSet::new();

    if let Some(athena) = vault.profiles.get(McpProfileId::Athena.as_str()) {
        for item in athena.items.values() {
            if !seen_templates.insert(item.template_id.clone()) {
                continue;
            }
            let Some((prefix, bare_raw)) = item.template_id.split_once(':') else {
                continue;
            };
            if prefix == "CosmeticLocker" || is_excluded_fngg_template(&item.template_id) {
                continue;
            }
            let bare = bare_raw.trim().to_ascii_lowercase();
            if let Some(allow) = allowlist {
                if !allow.contains(&bare) {
                    continue;
                }
            }
            let Some(numeric) = lookup_fngg_numeric_id(map, &item.template_id) else {
                continue;
            };
            fngg_ids.insert(numeric);
            item_rows.push(json!({
                "template_id": item.template_id,
                "bare_id": bare_raw,
                "fngg_id": numeric.to_string(),
            }));
        }
    }

    let ids: Vec<u64> = fngg_ids.into_iter().collect();
    let ids_strings: Vec<String> = ids.iter().map(|id| id.to_string()).collect();
    let locker_url = encode_fngg_locker_url(vault, &ids.iter().copied().collect())?;
    let shareable_json = build_fngg_shareable_json(
        &vault.account_id,
        &vault.display_name,
        &locker_url,
        &ids_strings,
        &item_rows,
    );
    Ok(FnggExportResponse {
        account_id: vault.account_id.clone(),
        cosmetic_count: ids_strings.len(),
        fngg_ids: ids_strings,
        shareable_json,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use project_r_shared::ProgressionMode;

    fn allowlist(ids: &[&str]) -> HashSet<String> {
        ids.iter().map(|id| id.to_ascii_lowercase()).collect()
    }

    fn progression_vault() -> AccountVault {
        crate::catalog::build_default_vault(
            "ProjectR_OfflineUser",
            "Tester",
            ProgressionMode::Progression,
            13_500,
            3,
        )
    }

    fn add_athena_item(vault: &mut AccountVault, template_id: &str) {
        let athena = vault.profiles.get_mut("athena").unwrap();
        athena.items.insert(
            template_id.to_string(),
            McpItem {
                template_id: template_id.to_string(),
                attributes: json!({ "item_seen": true }),
                quantity: 1,
            },
        );
    }

    #[test]
    fn query_profile_serializes_founder_milestones_and_stats() {
        let vault = crate::catalog::build_default_vault(
            "ProjectR_OfflineUser",
            "Tester",
            ProgressionMode::UnlockAll,
            500_000,
            0,
        );

        let athena = profile_for_query_response(&vault, &vault.profiles["athena"]);
        assert_eq!(athena["created"], json!("2017-09-12T00:00:00.000Z"));
        assert_eq!(athena["stats"]["attributes"]["accountLevel"], json!(1000));
        assert_eq!(athena["stats"]["attributes"]["lifetime_wins"], json!(0));
        assert_eq!(athena["stats"]["attributes"]["book_level"], json!(1000));

        let common_core = profile_for_query_response(&vault, &vault.profiles["common_core"]);
        assert_eq!(common_core["created"], json!("2017-07-25T00:00:00.000Z"));
        assert_eq!(common_core["stats"]["attributes"]["accountLevel"], json!(1000));
        assert_eq!(common_core["stats"]["attributes"]["book_level"], json!(1000));
        // Unlock All clamps the V-Bucks wallet to the 250,000 cap.
        assert_eq!(
            common_core["items"]["Currency:MtxPurchased"]["quantity"],
            json!(250_000)
        );
        assert_eq!(
            common_core["items"]["Currency:MtxGiveaway"]["quantity"],
            json!(0)
        );
        assert_eq!(
            common_core["items"]["Currency:MtxComplimentary"]["quantity"],
            json!(0)
        );
    }

    #[test]
    fn normalize_backfills_old_accounts_and_is_idempotent() {
        let mut vault = progression_vault();
        {
            let athena = vault.profiles.get_mut("athena").unwrap();
            athena.created = Utc.with_ymd_and_hms(2026, 1, 1, 0, 0, 0).single().unwrap();
            if let Some(attrs) = athena.stats.get_mut("attributes").and_then(Value::as_object_mut) {
                attrs.remove("accountLevel");
                attrs.remove("lifetime_wins");
            }
        }
        {
            let common_core = vault.profiles.get_mut("common_core").unwrap();
            common_core.created = Utc.with_ymd_and_hms(2020, 5, 5, 0, 0, 0).single().unwrap();
            common_core.items.remove("Currency:MtxGiveaway");
            common_core.items.remove("Currency:MtxComplimentary");
        }

        assert!(normalize_account_milestones(&mut vault));
        assert_eq!(
            vault.profiles["athena"].created,
            athena_created_milestone()
        );
        assert_eq!(
            vault.profiles["common_core"].created,
            common_core_created_milestone()
        );
        assert_eq!(
            vault.profiles["athena"].stats["attributes"]["accountLevel"],
            json!(1)
        );
        assert!(vault.profiles["common_core"].items.contains_key("Currency:MtxGiveaway"));
        assert!(vault.profiles["common_core"].items.contains_key("Currency:MtxComplimentary"));
        assert!(!normalize_account_milestones(&mut vault));
    }

    #[test]
    fn fngg_link_round_trip_keeps_metadata_and_items() {
        let mut vault = progression_vault();
        add_athena_item(&mut vault, "AthenaCharacter:CID_694_Athena_Commando_M_CatBurglar");
        add_athena_item(&mut vault, "AthenaCharacter:CID_028_Athena_Commando_F");
        add_athena_item(&mut vault, "AthenaDance:EID_TakeTheL");
        add_athena_item(&mut vault, "AthenaCharacter:CID_999_Custom_Unmapped");

        let map = bundled_items_map();
        let allow = allowlist(&[
            "cid_694_athena_commando_m_catburglar",
            "cid_028_athena_commando_f",
            "eid_takethel",
            "cid_999_custom_unmapped",
        ]);
        let export = build_fngg_link(&vault, &map, &allow, &FnggUnreleased::default()).unwrap();

        assert!(export.url.starts_with("https://fortnite.gg/"));
        assert_eq!(export.created, "2017-09-12T00:00:00.000Z");
        assert_eq!(export.vbucks, 13_500);
        assert_eq!(export.account_level, 1);
        assert_eq!(export.book_level, 1);
        assert_eq!(export.exported_count, 3);
        assert_eq!(export.unmapped_count, 1);
        assert_eq!(export.custom_count, 1);
        // Includes the 2 default banner items (icon + color) in the default vault.
        assert_eq!(export.total_owned, 6);

        let encoded = export
            .url
            .strip_prefix(FORTNITE_GG_LOCKER_URL_PREFIX)
            .unwrap();
        assert!(!encoded.contains('='));
        assert!(!encoded.contains('+'));
        assert!(!encoded.contains('/'));

        let decoded = decode_fngg_payload(encoded).unwrap();
        assert_eq!(decoded.created, "2017-09-12T00:00:00.000Z");
        assert_eq!(decoded.vbucks, Some(13_500));
        assert_eq!(decoded.account_level, Some(1));
        assert_eq!(decoded.lifetime_wins, Some(0));
        assert_eq!(decoded.book_level, Some(1));
        assert_eq!(decoded.display_name.as_deref(), Some("Tester"));
        assert_eq!(decoded.item_ids, vec![261, 899, 4032]);
    }

    #[test]
    fn portal_athena_json_items_merge_into_export_vault() {
        let mut vault = progression_vault();
        let athena_json = json!({
            "profileChanges": [{
                "changeType": "fullProfileUpdate",
                "profile": {
                    "profileId": "athena",
                    "items": {
                        "AthenaCharacter:CID_028_Athena_Commando_F": {
                            "templateId": "AthenaCharacter:CID_028_Athena_Commando_F",
                            "attributes": {},
                            "quantity": 1
                        },
                        "AthenaDance:EID_TakeTheL": {
                            "templateId": "AthenaDance:EID_TakeTheL",
                            "attributes": {},
                            "quantity": 1
                        },
                        "AthenaCharacter:CID_161_Athena_Commando_M_Drift": {
                            "templateId": "AthenaCharacter:CID_161_Athena_Commando_M_Drift",
                            "attributes": {},
                            "quantity": 1
                        }
                    }
                }
            }]
        });

        assert_eq!(merge_portal_athena_json(&mut vault, &athena_json), 3);
        // Drift never hit the Item Shop, but it is officially released, so it stays.
        let allow = allowlist(&[
            "cid_028_athena_commando_f",
            "eid_takethel",
            "cid_161_athena_commando_m_drift",
            "cid_999_custom_unmapped",
        ]);
        let export = build_fngg_link(
            &vault,
            &bundled_items_map(),
            &allow,
            &FnggUnreleased::default(),
        )
        .unwrap();
        assert_eq!(export.exported_count, 3);
        assert_eq!(export.unmapped_count, 0);
        // Includes the 2 default banner items (icon + color) in the default vault.
        assert_eq!(export.total_owned, 5);
        let decoded = decode_fngg_payload(
            export
                .url
                .strip_prefix(FORTNITE_GG_LOCKER_URL_PREFIX)
                .unwrap(),
        )
        .unwrap();
        assert_eq!(decoded.item_ids, vec![766, 899, 4032]);
    }

    #[test]
    fn fngg_export_covers_vehicle_festival_lego_banner_and_companion_cosmetics() {
        let mut vault = progression_vault();
        add_athena_item(&mut vault, "VehicleCosmetics_Skin:ID_Skin_Octane");
        add_athena_item(&mut vault, "SparksSong:SID_Flake");
        add_athena_item(&mut vault, "JunoOutfitStyle:JIDO_Character_AccentWall");
        add_athena_item(&mut vault, "BannerToken:BRS12_BrazilToucan");
        add_athena_item(&mut vault, "CosmeticCompanion:Companion_Louis");
        add_athena_item(&mut vault, "BeanOutfit:Bean_60sHippieA");
        add_athena_item(&mut vault, "AthenaCharacter:CID_999_Custom_Unmapped");

        let map: FnggItemMap = [
            ("id_skin_octane", "5001"),
            ("sid_flake", "5002"),
            ("character_accentwall", "5003"),
            ("brs12_braziltoucan", "5004"),
            ("companion_louis", "5005"),
        ]
        .into_iter()
        .map(|(key, value)| (key.to_string(), value.to_string()))
        .collect();

        let allow = allowlist(&[
            "id_skin_octane",
            "sid_flake",
            "jido_character_accentwall",
            "brs12_braziltoucan",
            "companion_louis",
            "bean_60shippiea",
            "cid_999_custom_unmapped",
        ]);
        let export = build_fngg_link(&vault, &map, &allow, &FnggUnreleased::default()).unwrap();
        assert_eq!(export.exported_count, 5);
        assert_eq!(export.unmapped_count, 2);
        // Includes the 2 default banner items (icon + color) in the default vault.
        assert_eq!(export.total_owned, 9);
        let decoded = decode_fngg_payload(
            export
                .url
                .strip_prefix(FORTNITE_GG_LOCKER_URL_PREFIX)
                .unwrap(),
        )
        .unwrap();
        assert_eq!(decoded.item_ids, vec![5001, 5002, 5003, 5004, 5005]);
    }

    #[test]
    fn fngg_export_drops_ranker_umbrella_variants_and_keeps_default_umbrella() {
        let mut vault = progression_vault();
        add_athena_item(&mut vault, "AthenaGlider:Umbrella_Bronze");
        add_athena_item(&mut vault, "AthenaGlider:Umbrella_Silver");
        add_athena_item(&mut vault, "AthenaGlider:Umbrella_Gold");
        add_athena_item(&mut vault, "AthenaGlider:Umbrella_Platinum");
        add_athena_item(&mut vault, "AthenaGlider:Solo_Umbrella");
        add_athena_item(&mut vault, "AthenaGlider:DefaultGlider");

        let map: FnggItemMap = [
            ("umbrella_bronze", "23552"),
            ("umbrella_silver", "23556"),
            ("umbrella_gold", "23554"),
            ("umbrella_platinum", "23555"),
            ("solo_umbrella", "1495"),
            ("defaultglider", "1333"),
        ]
        .into_iter()
        .map(|(key, value)| (key.to_string(), value.to_string()))
        .collect();

        let allow = allowlist(&[
            "umbrella_bronze",
            "umbrella_silver",
            "umbrella_gold",
            "umbrella_platinum",
            "solo_umbrella",
            "defaultglider",
        ]);
        let export = build_fngg_link(&vault, &map, &allow, &FnggUnreleased::default()).unwrap();
        assert_eq!(export.exported_count, 2);
        assert_eq!(export.unmapped_count, 0);
        // Includes the 2 default banner items (icon + color) in the default vault.
        assert_eq!(export.total_owned, 4);
        let decoded = decode_fngg_payload(
            export
                .url
                .strip_prefix(FORTNITE_GG_LOCKER_URL_PREFIX)
                .unwrap(),
        )
        .unwrap();
        assert_eq!(decoded.item_ids, vec![1333, 1495]);
    }

    #[test]
    fn fngg_export_adds_fortnite_gg_bundles_but_not_item_packs() {
        let mut vault = progression_vault();
        add_athena_item(&mut vault, "AthenaCharacter:CID_694_Athena_Commando_M_CatBurglar");
        add_athena_item(&mut vault, "AthenaBackpack:Backpack_PineTrimPack");

        let map: FnggItemMap = [
            ("cid_694_athena_commando_m_catburglar", "261"),
            ("backpack_pinetrimpack", "19977"),
            ("darkminionbundle", "7578"),
            ("bundle_fuzzystripe", "15225"),
            ("pack_ps_blazinwheelspack", "20479"),
            ("galaxypack", "7530"),
            ("galaxyknightleveluppack", "9203"),
            ("jbpid_vesr_partsbundle_14", "23666"),
            ("character_pinetrimpack", "19976"),
            ("pickaxe_surgeraven_pack", "21028"),
        ]
        .into_iter()
        .map(|(key, value)| (key.to_string(), value.to_string()))
        .collect();

        let allow = allowlist(&[
            "cid_694_athena_commando_m_catburglar",
            "backpack_pinetrimpack",
        ]);
        let export = build_fngg_link(&vault, &map, &allow, &FnggUnreleased::default()).unwrap();
        assert_eq!(export.exported_count, 2);
        assert_eq!(export.bundle_count, 5);
        // Includes the 2 default banner items (icon + color) in the default vault.
        assert_eq!(export.total_owned, 4);
        let decoded = decode_fngg_payload(
            export
                .url
                .strip_prefix(FORTNITE_GG_LOCKER_URL_PREFIX)
                .unwrap(),
        )
        .unwrap();
        assert_eq!(
            decoded.item_ids,
            vec![261, 7530, 7578, 9203, 15225, 19977, 20479]
        );
    }

    #[test]
    fn fngg_export_metadata_filter_keeps_released_items_and_drops_placeholders() {
        let item = |id: &str, name: &str, days: u64, released: bool| {
            json!({"id": id, "name": name, "isReleased": released, "shopDays": days})
        };
        assert!(is_fngg_exportable_meta_value(
            "cid_028_athena_commando_f",
            &item("CID_028_Athena_Commando_F", "Renegade Raider", 84, true)
        ));
        assert!(is_fngg_exportable_meta_value(
            "character_echonyx",
            &item("Character_EchoNyx", "Heavy Elite Legionnaire", 10, true)
        ));
        assert!(is_fngg_exportable_meta_value(
            "eid_mannequin",
            &item("EID_Mannequin", "Let's Go Back", 3, true)
        ));
        assert!(is_fngg_exportable_meta_value(
            "eid_testofwill",
            &item("EID_TestOfWill", "Test of Will", 3, true)
        ));
        assert!(is_fngg_exportable_meta_value(
            "cid_161_athena_commando_m_drift",
            &item("CID_161_Athena_Commando_M_Drift", "Drift", 0, true)
        ));
        assert!(!is_fngg_exportable_meta_value(
            "cid_556_athena_commando_f_rebirthdefaulta",
            &item(
                "CID_556_Athena_Commando_F_RebirthDefaultA",
                "Recruit",
                1,
                true
            )
        ));
        assert!(!is_fngg_exportable_meta_value(
            "bannertoken_075_s20_journeymmentor",
            &item("BannerToken_075_S20_JourneyMentor", "Banner", 4, true)
        ));
        assert!(!is_fngg_exportable_meta_value(
            "carskin_mapledefaulta",
            &item("CarSkin_MapleDefaultA", "Blank", 10, true)
        ));
        assert!(!is_fngg_exportable_meta_value(
            "cid_636_athena_commando_m_galileogondola_78mfz",
            &item(
                "CID_636_Athena_Commando_M_GalileoGondola_78MFZ",
                "Set_01_OA",
                1,
                true
            )
        ));
        assert!(!is_fngg_exportable_meta_value(
            "cid_a_272_athena_commando_f_prime",
            &item("CID_A_272_Athena_Commando_F_Prime", "Recon Raider", 1, true)
        ));
        assert!(!is_fngg_exportable_meta_value(
            "x_tbd",
            &item("X_TBD", "TBD", 5, true)
        ));
        assert!(!is_fngg_exportable_meta_value(
            "x_unreleased",
            &item("X_Unreleased", "Some Outfit", 5, false)
        ));
    }

    #[test]
    fn fngg_export_drops_unreleased_items_and_bundles_but_keeps_aliases() {
        let mut vault = progression_vault();
        add_athena_item(&mut vault, "AthenaBackpack:Backpack_BlankSlate");
        add_athena_item(&mut vault, "AthenaBackpack:Backpack_HawtChamp");

        let map: FnggItemMap = [
            ("backpack_blankslate", "25375"),
            ("backpack_hawtchamp", "9902"),
            ("darkminionbundle", "7578"),
            ("bananasplit_bundle", "20048"),
        ]
        .into_iter()
        .map(|(key, value)| (key.to_string(), value.to_string()))
        .collect();

        let unreleased = FnggUnreleased {
            item_ids: allowlist(&["backpack_blankslate"]),
            bundle_keys: allowlist(&["bananasplit_bundle"]),
        };
        let mut allow = allowlist(&["backpack_blankslate", "backpack_hawtchamp"]);
        filter_fngg_unreleased_allowlist(&mut allow, &unreleased);
        let export = build_fngg_link(&vault, &map, &allow, &unreleased).unwrap();
        assert_eq!(export.exported_count, 1);
        assert_eq!(export.bundle_count, 1);
        // Includes the 2 default banner items (icon + color) in the default vault.
        assert_eq!(export.total_owned, 4);
        let decoded = decode_fngg_payload(
            export
                .url
                .strip_prefix(FORTNITE_GG_LOCKER_URL_PREFIX)
                .unwrap(),
        )
        .unwrap();
        assert_eq!(decoded.item_ids, vec![7578, 9902]);
    }

    #[test]
    fn fngg_payload_uses_raw_deflate_not_zlib() {
        let encoded = encode_for_fortnite_gg("2017-09-12T00:00:00.000Z,261").unwrap();
        let bytes = URL_SAFE_NO_PAD.decode(&encoded).unwrap();
        let looks_like_zlib = bytes.len() >= 2
            && (bytes[0] & 0x0f) == 8
            && (((bytes[0] as u16) << 8) | bytes[1] as u16) % 31 == 0;
        assert!(!looks_like_zlib);
        assert_eq!(
            decode_from_fortnite_gg(&encoded).unwrap(),
            "2017-09-12T00:00:00.000Z,261"
        );
    }
}


#[cfg(test)]
mod connector_tests {
    use super::*;
    use project_r_shared::FnggImportSource;

    fn test_vault() -> AccountVault {
        crate::catalog::build_default_vault(
            "FnggRouteAccount",
            "Tester",
            project_r_shared::ProgressionMode::Progression,
            13_500,
            3,
        )
    }

    fn add_item(vault: &mut AccountVault, template_id: &str) {
        let athena = vault.profiles.get_mut("athena").unwrap();
        athena.items.insert(
            uuid::Uuid::new_v4().to_string(),
            McpItem {
                template_id: template_id.to_string(),
                attributes: json!({"item_seen": true}),
                quantity: 1,
            },
        );
    }

    fn tables() -> FnggLookupTables {
        let mut tables = FnggLookupTables::from_item_map_and_manifest(&bundled_items_map(), &[]);
        tables.slugs.insert(
            "renegaderaider".to_string(),
            "AthenaCharacter:cid_028_athena_commando_f".to_string(),
        );
        tables
    }

    #[test]
    fn parses_locker_url_json_and_numeric_ids() {
        let mut vault = test_vault();
        add_item(&mut vault, "AthenaCharacter:CID_694_Athena_Commando_M_CatBurglar");
        add_item(&mut vault, "AthenaDance:EID_TakeTheL");
        let exported = build_fngg_export_response(&vault, &bundled_items_map(), None).unwrap();
        assert_eq!(exported.cosmetic_count, 2);
        assert!(exported.fngg_ids.contains(&"261".to_string()));
        assert!(exported.fngg_ids.contains(&"4032".to_string()));
        let url = exported.shareable_json["url"].as_str().unwrap().to_string();
        assert!(url.starts_with(FORTNITE_GG_LOCKER_URL_PREFIX));

        let req = FnggImportRequest {
            source: FnggImportSource::LockerUrl { url: url.clone() },
            overwrite: false,
            target_build: Some("14.60".to_string()),
            grant_variants: false,
        };
        let ids = extract_fngg_template_ids(&req, &tables()).unwrap();
        assert!(ids.iter().any(|id| id.eq_ignore_ascii_case("AthenaCharacter:cid_694_athena_commando_m_catburglar")));
        assert!(ids.iter().any(|id| id.eq_ignore_ascii_case("AthenaDance:eid_takethel")));

        // JSON dump with mixed numeric IDs, direct template ID, and slug.
        let json_req = FnggImportRequest {
            source: FnggImportSource::FnggJson {
                payload: json!({
                    "items": [261, "CID_028_Athena_Commando_F"],
                    "outfits": ["renegaderaider"],
                    "templateIds": ["AthenaBackpack:BID_004_BlackKnight"]
                }),
            },
            overwrite: false,
            target_build: None,
            grant_variants: true,
        };
        let from_json = extract_fngg_template_ids(&json_req, &tables()).unwrap();
        assert!(from_json
            .iter()
            .any(|id| id.eq_ignore_ascii_case("AthenaCharacter:cid_028_athena_commando_f")));
        assert!(from_json.iter().any(|id| id == "AthenaBackpack:BID_004_BlackKnight"));
        assert!(from_json.iter().any(|id| id.contains("catburglar")));
        assert!(from_json.iter().any(|id| id.contains("cid_028_athena_commando_f")));
    }

    #[test]
    fn export_import_round_trip_and_build_filtering() {
        let mut source = test_vault();
        add_item(&mut source, "AthenaCharacter:CID_028_Athena_Commando_F");
        add_item(&mut source, "AthenaDance:EID_TakeTheL");
        add_item(&mut source, "CosmeticLocker:CosmeticLocker_Athena");
        source
            .profiles
            .get_mut("athena")
            .unwrap()
            .items
            .insert(
                "CosmeticLocker:cosmeticlocker_athena".to_string(),
                McpItem {
                    template_id: "CosmeticLocker:cosmeticlocker_athena".to_string(),
                    attributes: json!({}),
                    quantity: 1,
                },
            );
        let exported = build_fngg_export_response(&source, &bundled_items_map(), None).unwrap();
        assert_eq!(exported.cosmetic_count, 2);
        let url = exported.shareable_json["url"].as_str().unwrap();

        let mut target = test_vault();
        let req = FnggImportRequest {
            source: FnggImportSource::LockerUrl { url: url.to_string() },
            overwrite: true,
            target_build: Some("14.60".to_string()),
            grant_variants: false,
        };
        let ids = extract_fngg_template_ids(&req, &tables()).unwrap();
        let outcome = apply_fngg_import_to_vault(&mut target, ids, &req, |_| Vec::new()).unwrap();
        assert_eq!(outcome.imported_count, 2);
        let athena = &target.profiles["athena"];
        assert!(athena.items.contains_key("CosmeticLocker:cosmeticlocker_athena"));
        assert!(crate::shop_ai::items_contain_template(
            &athena.items,
            "AthenaCharacter:cid_028_athena_commando_f"
        ));
        assert!(crate::shop_ai::items_contain_template(
            &athena.items,
            "AthenaDance:eid_takethel"
        ));

        // Build filtering skips Kicks below 28.00.
        let mut filtered = test_vault();
        let filter_req = FnggImportRequest {
            source: FnggImportSource::CosmeticIds {
                ids: vec![
                    "CID_028_Athena_Commando_F".to_string(),
                    "Shoes_AtlasBrightAttire".to_string(),
                ],
            },
            overwrite: false,
            target_build: Some("14.60".to_string()),
            grant_variants: false,
        };
        let filter_ids = extract_fngg_template_ids(&filter_req, &tables()).unwrap();
        let outcome = apply_fngg_import_to_vault(&mut filtered, filter_ids, &filter_req, |_| Vec::new()).unwrap();
        assert_eq!(outcome.imported_count, 1);
        assert_eq!(outcome.skipped_incompatible_count, 1);
        assert!(!crate::shop_ai::items_contain_template(
            &filtered.profiles["athena"].items,
            "AthenaShoe:Shoes_AtlasBrightAttire"
        ));
    }

    #[test]
    fn slug_and_fortnite_api_mapping_work_offline() {
        let mut tables = FnggLookupTables::from_item_map_and_manifest(&bundled_items_map(), &[]);
        tables.merge_fortnite_api_cosmetics(&json!({
            "data": [{"id": "CID_694_Athena_Commando_M_CatBurglar", "name": "Midas"}]
        }));
        assert_eq!(
            tables.resolve_token("midas").as_deref(),
            Some("AthenaCharacter:CID_694_Athena_Commando_M_CatBurglar")
        );
        assert_eq!(tables.resolve_token("261").as_deref(), Some("AthenaCharacter:cid_694_athena_commando_m_catburglar"));
    }
}
