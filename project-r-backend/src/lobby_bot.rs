//! ProjectR-LobbyBot: lobby bot manager for the local Project R backend.
//!
//! Scope: bots in this module exist only inside the local backend (offline / private LAN).
//! It generates virtual bot accounts, keeps local party state, stores an encrypted
//! device-auth vault (AES-256-GCM), and broadcasts presence/chat updates to the local
//! XMPP bridge and WebSocket dashboard.
//!
//! It does NOT connect bots to Epic's live XMPP or live party services, and it does not
//! send anything to live players.

use crate::catalog::preseeded_cosmetic_catalog;
use crate::services::asset_resolver::AssetResolverService;
use aes_gcm::aead::rand_core::RngCore;
use aes_gcm::aead::{Aead, OsRng, Payload};
use aes_gcm::{Aes256Gcm, KeyInit, Nonce};
use base64::{engine::general_purpose::STANDARD as B64, Engine as _};
use chrono::Utc;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{HashMap, VecDeque};
use std::path::Path;
use std::sync::{Arc, Mutex, RwLock};
use tokio::sync::{broadcast, oneshot};
use uuid::Uuid;

pub const VAULT_KEY_ENV: &str = "LOBBY_BOT_VAULT_KEY";
pub const VAULT_KEY_HINT: &str =
    "Set LOBBY_BOT_VAULT_KEY to 32 random bytes (64 hex characters or base64) to unlock the vault.";
pub const EPIC_TOKEN_URL: &str = "https://account-public-service-prod.ol.epicgames.com/account/api/oauth/token";
pub const PLATFORMS: &[&str] = &["WIN", "PS5", "XSX", "SWT", "IOS", "AND"];
pub const PLAYLISTS: &[&str] = &[
    "Playlist_DefaultSolo",
    "Playlist_DefaultDuo",
    "Playlist_DefaultTrio",
    "Playlist_DefaultSquad",
    "Playlist_NoBuildBR_Solo",
    "Playlist_NoBuildBR_Duo",
    "Playlist_NoBuildBR_Squad",
    "Playlist_Reload_Duo",
    "Playlist_PlaygroundV2",
    "Playlist_Papaya",
];
pub const AUTOMATION_MODES: &[&str] = &["bot_lobby", "stay_in_match", "afkhub"];

const MAX_ACTIVITY: usize = 80;

// ---------------------------------------------------------------------------
// SQLite migrations (isolated DB file: ProjectR_Data/lobby_bots.sqlite)
// ---------------------------------------------------------------------------

const MIGRATION_1: &str = r#"
CREATE TABLE IF NOT EXISTS lobby_bots (
    id TEXT PRIMARY KEY,
    mode TEXT NOT NULL,
    account_id TEXT NOT NULL,
    display_name TEXT NOT NULL,
    xmpp_jid TEXT NOT NULL,
    owner_user_id TEXT,
    vault_id TEXT,
    settings_json TEXT NOT NULL,
    cosmetics_json TEXT NOT NULL,
    created_at TEXT NOT NULL,
    state TEXT NOT NULL DEFAULT 'Offline'
);
CREATE TABLE IF NOT EXISTS bot_device_auth_vault (
    id TEXT PRIMARY KEY,
    label TEXT NOT NULL,
    account_id TEXT NOT NULL,
    device_id_nonce BLOB NOT NULL,
    device_id_cipher BLOB NOT NULL,
    secret_nonce BLOB NOT NULL,
    secret_cipher BLOB NOT NULL,
    owner_user_id TEXT,
    created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS bot_presets (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    cosmetics_json TEXT NOT NULL,
    settings_json TEXT,
    created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_lobby_bots_vault ON lobby_bots(vault_id);
"#;

fn init_db(conn: &Connection) -> Result<(), String> {
    conn.execute_batch(
        "PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA foreign_keys=ON;
         CREATE TABLE IF NOT EXISTS lobby_bot_migrations (
             version INTEGER PRIMARY KEY,
             applied_at TEXT NOT NULL
         );",
    )
    .map_err(|e| format!("Failed to prepare lobby bot database: {e}"))?;
    let applied: i64 = conn
        .query_row(
            "SELECT COALESCE(MAX(version), 0) FROM lobby_bot_migrations",
            [],
            |row| row.get(0),
        )
        .map_err(|e| format!("Failed reading lobby bot migrations: {e}"))?;
    if applied < 1 {
        conn.execute_batch(MIGRATION_1)
            .map_err(|e| format!("Failed applying lobby bot migration 1: {e}"))?;
        conn.execute(
            "INSERT INTO lobby_bot_migrations (version, applied_at) VALUES (1, ?1)",
            params![now_rfc3339()],
        )
        .map_err(|e| format!("Failed recording lobby bot migration 1: {e}"))?;
    }
    Ok(())
}

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum BotMode {
    Virtual,
    Linked,
}

impl BotMode {
    fn as_str(self) -> &'static str {
        match self {
            BotMode::Virtual => "virtual",
            BotMode::Linked => "linked",
        }
    }
    fn parse(raw: &str) -> Option<Self> {
        match raw.trim().to_ascii_lowercase().as_str() {
            "virtual" => Some(BotMode::Virtual),
            "linked" => Some(BotMode::Linked),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub enum BotState {
    Offline,
    Authenticating,
    IdleInLobby,
    InParty,
    Ready,
    InMatch,
    Error,
}

impl BotState {
    fn parse(raw: &str) -> Self {
        match raw.trim() {
            "Authenticating" => BotState::Authenticating,
            "IdleInLobby" => BotState::IdleInLobby,
            "InParty" => BotState::InParty,
            "Ready" => BotState::Ready,
            "InMatch" => BotState::InMatch,
            "Error" => BotState::Error,
            _ => BotState::Offline,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CosmeticSlot {
    Outfit,
    BackBling,
    Pickaxe,
    Emote,
    Kicks,
    Wrap,
    Banner,
}

impl CosmeticSlot {
    pub fn parse(raw: &str) -> Option<Self> {
        match raw.trim().to_ascii_lowercase().replace('-', "_").as_str() {
            "outfit" | "skin" | "character" => Some(CosmeticSlot::Outfit),
            "backbling" | "back_bling" | "backpack" | "back_blings" => Some(CosmeticSlot::BackBling),
            "pickaxe" => Some(CosmeticSlot::Pickaxe),
            "emote" | "dance" => Some(CosmeticSlot::Emote),
            "kicks" | "shoes" | "shoe" => Some(CosmeticSlot::Kicks),
            "wrap" => Some(CosmeticSlot::Wrap),
            "banner" => Some(CosmeticSlot::Banner),
            _ => None,
        }
    }

    pub fn key(self) -> &'static str {
        match self {
            CosmeticSlot::Outfit => "outfit",
            CosmeticSlot::BackBling => "backBling",
            CosmeticSlot::Pickaxe => "pickaxe",
            CosmeticSlot::Emote => "emote",
            CosmeticSlot::Kicks => "kicks",
            CosmeticSlot::Wrap => "wrap",
            CosmeticSlot::Banner => "banner",
        }
    }

    fn template_prefix(self) -> Option<&'static str> {
        match self {
            CosmeticSlot::Outfit => Some("AthenaCharacter"),
            CosmeticSlot::BackBling => Some("AthenaBackpack"),
            CosmeticSlot::Pickaxe => Some("AthenaPickaxe"),
            CosmeticSlot::Emote => Some("AthenaDance"),
            CosmeticSlot::Kicks => Some("CosmeticShoes"),
            CosmeticSlot::Wrap => Some("AthenaItemWrap"),
            CosmeticSlot::Banner => None,
        }
    }

    fn category_dir(self) -> Option<&'static str> {
        match self {
            CosmeticSlot::Outfit => Some("outfits"),
            CosmeticSlot::BackBling => Some("backblings"),
            CosmeticSlot::Pickaxe => Some("pickaxes"),
            CosmeticSlot::Emote => Some("emotes"),
            CosmeticSlot::Kicks => Some("shoes"),
            CosmeticSlot::Wrap => Some("wraps"),
            CosmeticSlot::Banner => None,
        }
    }
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct EquippedCosmetics {
    pub outfit: String,
    pub back_bling: String,
    pub pickaxe: String,
    pub emote: String,
    pub kicks: String,
    pub wrap: String,
    pub banner: String,
}

impl EquippedCosmetics {
    #[allow(dead_code)]
    fn get(&self, slot: CosmeticSlot) -> &str {
        match slot {
            CosmeticSlot::Outfit => &self.outfit,
            CosmeticSlot::BackBling => &self.back_bling,
            CosmeticSlot::Pickaxe => &self.pickaxe,
            CosmeticSlot::Emote => &self.emote,
            CosmeticSlot::Kicks => &self.kicks,
            CosmeticSlot::Wrap => &self.wrap,
            CosmeticSlot::Banner => &self.banner,
        }
    }

    fn set(&mut self, slot: CosmeticSlot, value: String) {
        match slot {
            CosmeticSlot::Outfit => self.outfit = value,
            CosmeticSlot::BackBling => self.back_bling = value,
            CosmeticSlot::Pickaxe => self.pickaxe = value,
            CosmeticSlot::Emote => self.emote = value,
            CosmeticSlot::Kicks => self.kicks = value,
            CosmeticSlot::Wrap => self.wrap = value,
            CosmeticSlot::Banner => self.banner = value,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BotSettings {
    pub mode: String,
    pub auto_accept_friends: bool,
    pub auto_accept_invites: bool,
    pub auto_leave_on_launch: bool,
    pub playlist: String,
    pub bot_fill: u32,
    pub level: u32,
    pub crowns: u32,
    pub platform: String,
    pub whitelist: Vec<String>,
    pub party_pin: String,
}

impl Default for BotSettings {
    fn default() -> Self {
        Self {
            mode: "bot_lobby".to_string(),
            auto_accept_friends: true,
            auto_accept_invites: true,
            auto_leave_on_launch: true,
            playlist: "Playlist_DefaultSolo".to_string(),
            bot_fill: 99,
            level: 100,
            crowns: 99,
            platform: "WIN".to_string(),
            whitelist: Vec::new(),
            party_pin: String::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LobbyBot {
    pub id: String,
    pub mode: BotMode,
    pub account_id: String,
    pub display_name: String,
    pub xmpp_jid: String,
    pub owner_user_id: Option<String>,
    pub vault_id: Option<String>,
    pub state: BotState,
    pub last_error: Option<String>,
    pub equipped: EquippedCosmetics,
    pub settings: BotSettings,
    pub created_at: String,
    #[serde(default)]
    pub party_id: Option<String>,
    #[serde(skip)]
    pub uptime_started_at: Option<i64>,
    #[serde(skip)]
    pub local_session_expires_at: i64,
    #[serde(skip)]
    pub retry_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VaultSummary {
    pub id: String,
    pub label: String,
    pub account_id_masked: String,
    pub owner_user_id: Option<String>,
    pub created_at: String,
    pub has_device_id: bool,
    pub has_secret: bool,
}

#[derive(Debug, Clone)]
struct VaultRecord {
    id: String,
    label: String,
    account_id: String,
    device_id_nonce: Vec<u8>,
    device_id_cipher: Vec<u8>,
    secret_nonce: Vec<u8>,
    secret_cipher: Vec<u8>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BotPreset {
    pub id: String,
    pub name: String,
    pub cosmetics: EquippedCosmetics,
    #[serde(default)]
    pub settings: Option<BotSettings>,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CosmeticHit {
    pub template_id: String,
    pub bare_id: String,
    pub category: String,
    pub name: String,
    pub png_url: Option<String>,
}

#[derive(Debug, Clone)]
struct LocalParty {
    id: String,
    leader: String,
    members: Vec<String>,
    ready: Vec<String>,
    playlist: String,
    bot_fill: u32,
    in_match: bool,
}

#[derive(Default)]
struct Runtime {
    bots: HashMap<String, LobbyBot>,
    parties: HashMap<String, LocalParty>,
    friends: HashMap<String, Vec<String>>,
    activity: VecDeque<String>,
}

// ---------------------------------------------------------------------------
// Vault crypto (AES-256-GCM)
// ---------------------------------------------------------------------------

pub fn parse_vault_key(raw: &str) -> Result<[u8; 32], String> {
    let trimmed = raw.trim();
    if trimmed.len() == 64 && trimmed.bytes().all(|b| b.is_ascii_hexdigit()) {
        let mut out = [0u8; 32];
        for (i, byte) in out.iter_mut().enumerate() {
            *byte = u8::from_str_radix(&trimmed[i * 2..i * 2 + 2], 16)
                .map_err(|_| "LOBBY_BOT_VAULT_KEY is not valid hex.".to_string())?;
        }
        return Ok(out);
    }
    if let Ok(bytes) = B64.decode(trimmed) {
        if bytes.len() == 32 {
            let mut out = [0u8; 32];
            out.copy_from_slice(&bytes);
            return Ok(out);
        }
    }
    Err(format!(
        "LOBBY_BOT_VAULT_KEY must be 32 bytes as 64 hex characters or base64. {VAULT_KEY_HINT}"
    ))
}

#[allow(dead_code)]
pub fn generate_vault_key() -> String {
    let mut key = [0u8; 32];
    OsRng.fill_bytes(&mut key);
    key.iter().map(|b| format!("{b:02x}")).collect()
}

fn aad_for(vault_id: &str, label: &str, account_id: &str) -> String {
    format!("{vault_id}:{label}:{account_id}")
}

#[allow(deprecated)]
fn encrypt_field(key: &[u8; 32], plaintext: &str, aad: &str) -> Result<(Vec<u8>, Vec<u8>), String> {
    let cipher = Aes256Gcm::new_from_slice(key).map_err(|_| "Invalid vault key length.".to_string())?;
    let mut nonce_bytes = [0u8; 12];
    OsRng.fill_bytes(&mut nonce_bytes);
    let nonce = Nonce::from_slice(&nonce_bytes);
    let ciphertext = cipher
        .encrypt(
            nonce,
            Payload {
                msg: plaintext.as_bytes(),
                aad: aad.as_bytes(),
            },
        )
        .map_err(|_| "AES-256-GCM encryption failed.".to_string())?;
    Ok((nonce_bytes.to_vec(), ciphertext))
}

#[allow(deprecated)]
fn decrypt_field(
    key: &[u8; 32],
    nonce_bytes: &[u8],
    ciphertext: &[u8],
    aad: &str,
) -> Result<String, String> {
    if nonce_bytes.len() != 12 {
        return Err("Stored vault nonce is invalid.".to_string());
    }
    let cipher = Aes256Gcm::new_from_slice(key).map_err(|_| "Invalid vault key length.".to_string())?;
    let nonce = Nonce::from_slice(nonce_bytes);
    let plaintext = cipher
        .decrypt(
            nonce,
            Payload {
                msg: ciphertext,
                aad: aad.as_bytes(),
            },
        )
        .map_err(|_| "Vault decryption failed: wrong key or corrupted entry.".to_string())?;
    String::from_utf8(plaintext).map_err(|_| "Stored vault value is not valid UTF-8.".to_string())
}

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

fn now_rfc3339() -> String {
    Utc::now().to_rfc3339()
}

fn now_ts() -> i64 {
    Utc::now().timestamp()
}

fn short_id() -> String {
    Uuid::new_v4().simple().to_string()[..8].to_string()
}

pub fn mask_value(raw: &str) -> String {
    let n = raw.chars().count();
    if n <= 8 {
        return "••••".to_string();
    }
    let head: String = raw.chars().take(4).collect();
    let tail: String = raw.chars().skip(n - 4).collect();
    format!("{head}…{tail}")
}

fn is_safe_token(raw: &str) -> bool {
    !raw.is_empty()
        && raw.len() <= 256
        && raw
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-' | b'.' | b':'))
}

pub fn sanitize_display_name(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.chars().count() > 32 {
        return Err("Display name must be 1 to 32 characters.".to_string());
    }
    if !trimmed
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || matches!(c, ' ' | '_' | '-' | '.'))
    {
        return Err("Display name can use letters, numbers, spaces, '.', '_' and '-' only.".to_string());
    }
    Ok(trimmed.to_string())
}

fn xml_escape(raw: &str) -> String {
    raw.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('\'', "&apos;")
        .replace('"', "&quot;")
}

fn category_dir_from_prefix(prefix_or_dash: &str) -> &'static str {
    let lower = prefix_or_dash.trim().to_ascii_lowercase();
    if lower.contains("backpack") || lower.starts_with("bid_") || lower == "backblings" {
        "backblings"
    } else if lower.contains("pickaxe") || lower.starts_with("pickaxe_") {
        "pickaxes"
    } else if lower.contains("glider") || lower.starts_with("glider_") {
        "gliders"
    } else if lower.contains("dance") || lower.contains("emote") || lower.starts_with("eid_") {
        "emotes"
    } else if lower.contains("wrap") || lower.starts_with("wrap_") {
        "wraps"
    } else if lower.contains("shoes") || lower.contains("kicks") || lower.starts_with("shoes_") {
        "shoes"
    } else if lower.contains("music") {
        "music_packs"
    } else if lower.contains("contrail") || lower.contains("skydive") {
        "contrails"
    } else if lower.contains("loading") {
        "loading_screens"
    } else {
        "outfits"
    }
}

fn category_dir_for_entry(entry_category: &str, template_id: &str) -> &'static str {
    let lower = entry_category.trim().to_ascii_lowercase();
    match lower.as_str() {
        "outfits" | "outfit" | "characters" | "character" => return "outfits",
        "backblings" | "backbling" | "back_blings" | "backpack" | "backpacks" => return "backblings",
        "pickaxes" | "pickaxe" => return "pickaxes",
        "gliders" | "glider" => return "gliders",
        "emotes" | "emote" => return "emotes",
        "wraps" | "wrap" => return "wraps",
        "shoes" | "kicks" | "shoe" => return "shoes",
        "contrails" => return "contrails",
        "music_packs" => return "music_packs",
        "loading_screens" => return "loading_screens",
        _ => {}
    }
    let prefix = template_id.split(':').next().unwrap_or(template_id);
    category_dir_from_prefix(prefix)
}

fn prettify_bare(bare: &str) -> String {
    let mut out = String::new();
    for (idx, token) in bare.split('_').enumerate() {
        let lower = token.to_ascii_lowercase();
        if idx == 0 && (lower == "cid" || lower == "bid" || lower == "eid" || lower == "wrap") {
            continue;
        }
        if token.chars().all(|c| c.is_ascii_digit()) {
            continue;
        }
        if matches!(lower.as_str(), "athena" | "commando" | "m" | "f") {
            continue;
        }
        if !out.is_empty() {
            out.push(' ');
        }
        let mut chars = token.chars();
        if let Some(first) = chars.next() {
            out.push(first.to_ascii_uppercase());
            out.extend(chars);
        }
    }
    if out.trim().is_empty() {
        bare.to_string()
    } else {
        out.trim().to_string()
    }
}

/// Small built-in seed list so the picker works before the asset manifest is synced.
const BUILTIN_EXTRAS: &[(&str, &str)] = &[
    ("AthenaCharacter:CID_017_Athena_Commando_M", "Aerial Assault Trooper"),
    ("AthenaCharacter:CID_028_Athena_Commando_F", "Renegade Raider"),
    ("AthenaBackpack:BID_093_Celestial", "Galactic Disc"),
    ("AthenaBackpack:BID_004_BlackKnight", "Black Shield"),
    ("AthenaBackpack:BID_141_StreetOpsStealth", "Stealth Response Unit"),
    ("AthenaPickaxe:Pickaxe_Lockjaw", "Raider's Revenge"),
    ("AthenaPickaxe:Pickaxe_ID_116_Celestial", "Stellar Axe"),
    ("AthenaDance:EID_Floss", "Floss"),
    ("AthenaDance:EID_KPopDance03", "Scenario"),
    ("AthenaDance:EID_Worm", "The Worm"),
];

/// Only the template families the lobby bot slots support (outfits, back blings, pickaxes,
/// gliders, emotes, wraps, kicks, music packs, contrails). Other seeds (cars, wheels, sparks,
/// jam tracks, ...) are not lobby-bot cosmetics and stay out of the picker.
fn supported_category_for_template(template_id: &str) -> Option<&'static str> {
    let prefix = template_id.split(':').next().unwrap_or(template_id);
    match prefix.trim().to_ascii_lowercase().as_str() {
        "athenacharacter" => Some("outfits"),
        "athenabackpack" => Some("backblings"),
        "athenapickaxe" => Some("pickaxes"),
        "athenaglider" => Some("gliders"),
        "athenadance" => Some("emotes"),
        "athenaitemwrap" => Some("wraps"),
        "cosmeticshoes" => Some("shoes"),
        "athenamusicpack" => Some("music_packs"),
        "athenaskydivecontrail" => Some("contrails"),
        _ => None,
    }
}

/// Some upstream catalog entries for vehicles, instruments, jam tracks and rocket-racing
/// parts arrive tagged as `AthenaCharacter` (outfits). They are not lobby-bot cosmetics.
fn is_non_lobby_cosmetic_bare(bare_id: &str) -> bool {
    const BLOCKED: &[&str] = &[
        "carbody_", "wheel_", "sparks_", "jamtrack_", "boost_", "vehicle_", "vehiclecosmetics_",
        "sparkssong_", "suv_", "sedan_", "sportscar_",
    ];
    let lower = bare_id.trim().to_ascii_lowercase();
    BLOCKED.iter().any(|p| lower.starts_with(p))
}

pub fn builtin_catalog() -> Vec<CosmeticHit> {
    let mut out: Vec<CosmeticHit> = Vec::new();
    let mut seen: Vec<String> = Vec::new();
    for seed in preseeded_cosmetic_catalog() {
        let Some(category) = supported_category_for_template(seed.template_id) else {
            continue;
        };
        let category = category.to_string();
        let bare = seed.template_id.split(':').last().unwrap_or(seed.template_id).to_string();
        if seen.iter().any(|s| s.eq_ignore_ascii_case(&seed.template_id)) {
            continue;
        }
        seen.push(seed.template_id.to_string());
        let png_url = Some(format!("/api/assets/png/{category}/{bare}"));
        out.push(CosmeticHit {
            template_id: seed.template_id.to_string(),
            bare_id: bare.clone(),
            category,
            name: prettify_bare(&bare),
            png_url,
        });
    }
    for (template_id, name) in BUILTIN_EXTRAS {
        if seen.iter().any(|s| s.eq_ignore_ascii_case(template_id)) {
            continue;
        }
        let Some(category) = supported_category_for_template(template_id) else {
            continue;
        };
        seen.push((*template_id).to_string());
        let category = category.to_string();
        let bare = template_id.split(':').last().unwrap_or(template_id).to_string();
        let png_url = Some(format!("/api/assets/png/{category}/{bare}"));
        out.push(CosmeticHit {
            template_id: (*template_id).to_string(),
            bare_id: bare,
            category,
            name: (*name).to_string(),
            png_url,
        });
    }
    out
}

// ---------------------------------------------------------------------------
// Chat commands
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq)]
pub enum ChatCommand {
    Skin(String),
    Backpack(String),
    Pickaxe(String),
    Emote(String),
    StopEmote,
    Kicks(String),
    Wrap(String),
    Level(u32),
    Crowns(u32),
    Platform(String),
    Ready,
    Unready,
    Leave,
    Promote(Option<String>),
    Kick(String),
    Playlist(String),
    PresetSave(String),
    PresetLoad(String),
    Help,
}

pub fn parse_chat_command(line: &str) -> Option<ChatCommand> {
    let trimmed = line.trim();
    let body = trimmed.strip_prefix('!')?;
    let mut parts = body.splitn(2, char::is_whitespace);
    let head = parts.next()?.to_ascii_lowercase();
    let rest = parts.next().unwrap_or("").trim();
    let arg = || -> Result<String, String> {
        if rest.is_empty() {
            Err(format!("!{head} needs a value."))
        } else {
            Ok(rest.to_string())
        }
    };
    let cmd = match head.as_str() {
        "skin" | "outfit" => ChatCommand::Skin(arg().ok()?),
        "backpack" | "backbling" => ChatCommand::Backpack(arg().ok()?),
        "pickaxe" => ChatCommand::Pickaxe(arg().ok()?),
        "emote" => ChatCommand::Emote(arg().ok()?),
        "stopemote" => ChatCommand::StopEmote,
        "kicks" | "shoes" => ChatCommand::Kicks(arg().ok()?),
        "wrap" => ChatCommand::Wrap(arg().ok()?),
        "level" => ChatCommand::Level(arg().ok()?.parse::<u32>().ok()?),
        "crowns" => ChatCommand::Crowns(arg().ok()?.parse::<u32>().ok()?),
        "platform" => ChatCommand::Platform(arg().ok()?),
        "ready" => ChatCommand::Ready,
        "unready" => ChatCommand::Unready,
        "leave" => ChatCommand::Leave,
        "promote" => ChatCommand::Promote(if rest.is_empty() { None } else { Some(rest.to_string()) }),
        "kick" => ChatCommand::Kick(arg().ok()?),
        "playlist" => ChatCommand::Playlist(arg().ok()?),
        "preset" => {
            let mut sub = rest.splitn(2, char::is_whitespace);
            let action = sub.next()?.to_ascii_lowercase();
            let name = sub.next().unwrap_or("").trim().to_string();
            if name.is_empty() {
                return None;
            }
            match action.as_str() {
                "save" => ChatCommand::PresetSave(name),
                "load" => ChatCommand::PresetLoad(name),
                _ => return None,
            }
        }
        "help" => ChatCommand::Help,
        _ => return None,
    };
    Some(cmd)
}

pub fn chat_help_text() -> &'static str {
    "Lobby bot commands: !skin, !backpack, !pickaxe, !emote, !stopemote, !kicks, !wrap, !level, !crowns, !platform, !ready, !unready, !leave, !promote, !kick, !playlist, !preset save|load, !help"
}

// ---------------------------------------------------------------------------
// Manager
// ---------------------------------------------------------------------------

pub struct LobbyBotManager {
    db: Mutex<Connection>,
    runtime: RwLock<Runtime>,
    events: broadcast::Sender<String>,
    resolver: Option<Arc<AssetResolverService>>,
    xmpp_tx: Option<broadcast::Sender<String>>,
    vault_key: Option<[u8; 32]>,
    vault_key_error: Option<String>,
    workers: Mutex<HashMap<String, oneshot::Sender<()>>>,
    #[allow(dead_code)]
    retry_counts: Mutex<HashMap<String, u32>>,
}

impl LobbyBotManager {
    pub fn open(
        db_path: &Path,
        resolver: Option<Arc<AssetResolverService>>,
        xmpp_tx: Option<broadcast::Sender<String>>,
    ) -> Result<Arc<Self>, String> {
        let (key, key_error) = match std::env::var(VAULT_KEY_ENV) {
            Ok(raw) if !raw.trim().is_empty() => match parse_vault_key(&raw) {
                Ok(k) => (Some(k), None),
                Err(e) => (None, Some(e)),
            },
            _ => (None, None),
        };
        Self::open_with_key(db_path, resolver, xmpp_tx, key, key_error)
    }

    pub fn open_with_key(
        db_path: &Path,
        resolver: Option<Arc<AssetResolverService>>,
        xmpp_tx: Option<broadcast::Sender<String>>,
        vault_key: Option<[u8; 32]>,
        vault_key_error: Option<String>,
    ) -> Result<Arc<Self>, String> {
        if let Some(parent) = db_path.parent() {
            if !parent.as_os_str().is_empty() && parent != Path::new(".") {
                std::fs::create_dir_all(parent)
                    .map_err(|e| format!("Failed to create lobby bot DB folder: {e}"))?;
            }
        }
        let conn = Connection::open(db_path)
            .map_err(|e| format!("Failed to open lobby bot SQLite DB {}: {e}", db_path.display()))?;
        init_db(&conn)?;

        let mut bots: HashMap<String, LobbyBot> = HashMap::new();
        {
            let mut stmt = conn
                .prepare(
                    "SELECT id, mode, account_id, display_name, xmpp_jid, owner_user_id, vault_id, settings_json, cosmetics_json, created_at, state FROM lobby_bots",
                )
                .map_err(|e| format!("Failed loading lobby bots: {e}"))?;
            let rows = stmt
                .query_map([], |row| {
                    let id: String = row.get(0)?;
                    let mode: String = row.get(1)?;
                    let account_id: String = row.get(2)?;
                    let display_name: String = row.get(3)?;
                    let xmpp_jid: String = row.get(4)?;
                    let owner_user_id: Option<String> = row.get(5)?;
                    let vault_id: Option<String> = row.get(6)?;
                    let settings_json: String = row.get(7)?;
                    let cosmetics_json: String = row.get(8)?;
                    let created_at: String = row.get(9)?;
                    let state: String = row.get(10)?;
                    Ok((
                        id,
                        mode,
                        account_id,
                        display_name,
                        xmpp_jid,
                        owner_user_id,
                        vault_id,
                        settings_json,
                        cosmetics_json,
                        created_at,
                        state,
                    ))
                })
                .map_err(|e| format!("Failed reading lobby bots: {e}"))?;
            for row in rows.flatten() {
                let (
                    id,
                    mode,
                    account_id,
                    display_name,
                    xmpp_jid,
                    owner_user_id,
                    vault_id,
                    settings_json,
                    cosmetics_json,
                    created_at,
                    state,
                ) = row;
                let settings: BotSettings = serde_json::from_str(&settings_json).unwrap_or_default();
                let equipped: EquippedCosmetics = serde_json::from_str(&cosmetics_json).unwrap_or_default();
                let persisted = BotState::parse(&state);
                // Parties are runtime-only, so anything that was in a party or mid-auth returns to idle.
                let state = match persisted {
                    BotState::Offline => BotState::Offline,
                    _ => BotState::IdleInLobby,
                };
                let bot = LobbyBot {
                    id: id.clone(),
                    mode: BotMode::parse(&mode).unwrap_or(BotMode::Virtual),
                    account_id,
                    display_name,
                    xmpp_jid,
                    owner_user_id,
                    vault_id,
                    state: state.clone(),
                    last_error: None,
                    equipped,
                    settings,
                    created_at,
                    party_id: None,
                    uptime_started_at: if state == BotState::Offline { None } else { Some(now_ts()) },
                    local_session_expires_at: now_ts() + 3600,
                    retry_at: 0,
                };
                bots.insert(id, bot);
            }
        }

        let (events, _) = broadcast::channel::<String>(64);
        Ok(Arc::new(Self {
            db: Mutex::new(conn),
            runtime: RwLock::new(Runtime {
                bots,
                ..Runtime::default()
            }),
            events,
            resolver,
            xmpp_tx,
            vault_key,
            vault_key_error,
            workers: Mutex::new(HashMap::new()),
            retry_counts: Mutex::new(HashMap::new()),
        }))
    }

    /// Start supervisor workers for bots that were idle before a restart.
    pub fn resume_workers(self: &Arc<Self>) {
        let ids: Vec<String> = {
            let rt = self.runtime.read().unwrap();
            rt.bots
                .values()
                .filter(|b| b.state != BotState::Offline)
                .map(|b| b.id.clone())
                .collect()
        };
        for id in ids {
            self.set_state(&id, BotState::IdleInLobby, None);
            self.ensure_worker(&id);
        }
    }

    pub fn subscribe(&self) -> broadcast::Receiver<String> {
        self.events.subscribe()
    }

    pub fn vault_locked(&self) -> bool {
        self.vault_key.is_none()
    }

    pub fn vault_key_error(&self) -> Option<String> {
        self.vault_key_error.clone()
    }

    #[allow(dead_code)]
    pub fn resolver(&self) -> Option<&Arc<AssetResolverService>> {
        self.resolver.as_ref()
    }

    fn emit(&self) {
        let _ = self.events.send(self.snapshot_json().to_string());
    }

    fn push_activity(&self, text: impl Into<String>) {
        {
            let mut rt = self.runtime.write().unwrap();
            rt.activity.push_front(format!("[{}] {}", Utc::now().format("%H:%M:%S"), text.into()));
            while rt.activity.len() > MAX_ACTIVITY {
                rt.activity.pop_back();
            }
        }
        self.emit();
    }

    fn persist_bot(&self, bot: &LobbyBot) -> Result<(), String> {
        let settings_json = serde_json::to_string(&bot.settings).map_err(|e| e.to_string())?;
        let cosmetics_json = serde_json::to_string(&bot.equipped).map_err(|e| e.to_string())?;
        let conn = self.db.lock().unwrap();
        conn.execute(
            "INSERT INTO lobby_bots (id, mode, account_id, display_name, xmpp_jid, owner_user_id, vault_id, settings_json, cosmetics_json, created_at, state)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)
             ON CONFLICT(id) DO UPDATE SET
               display_name = excluded.display_name,
               owner_user_id = excluded.owner_user_id,
               vault_id = excluded.vault_id,
               settings_json = excluded.settings_json,
               cosmetics_json = excluded.cosmetics_json,
               state = excluded.state",
            params![
                bot.id,
                bot.mode.as_str(),
                bot.account_id,
                bot.display_name,
                bot.xmpp_jid,
                bot.owner_user_id,
                bot.vault_id,
                settings_json,
                cosmetics_json,
                bot.created_at,
                format!("{:?}", bot.state),
            ],
        )
        .map_err(|e| format!("Failed saving lobby bot: {e}"))?;
        Ok(())
    }

    fn persist_state(&self, bot_id: &str, state: &BotState) {
        let conn = self.db.lock().unwrap();
        let _ = conn.execute(
            "UPDATE lobby_bots SET state = ?1 WHERE id = ?2",
            params![format!("{state:?}"), bot_id],
        );
    }

    fn persist_equipped(&self, bot: &LobbyBot) {
        if let Ok(cosmetics_json) = serde_json::to_string(&bot.equipped) {
            let conn = self.db.lock().unwrap();
            let _ = conn.execute(
                "UPDATE lobby_bots SET cosmetics_json = ?1 WHERE id = ?2",
                params![cosmetics_json, bot.id],
            );
        }
    }

    fn persist_settings(&self, bot: &LobbyBot) {
        if let Ok(settings_json) = serde_json::to_string(&bot.settings) {
            let conn = self.db.lock().unwrap();
            let _ = conn.execute(
                "UPDATE lobby_bots SET settings_json = ?1 WHERE id = ?2",
                params![settings_json, bot.id],
            );
        }
    }

    fn set_state(&self, bot_id: &str, state: BotState, error: Option<String>) {
        {
            let mut rt = self.runtime.write().unwrap();
            let Some(bot) = rt.bots.get_mut(bot_id) else {
                return;
            };
            bot.state = state.clone();
            bot.last_error = error;
            match state {
                BotState::Offline => bot.uptime_started_at = None,
                BotState::IdleInLobby | BotState::InParty | BotState::Ready | BotState::InMatch => {
                    bot.uptime_started_at.get_or_insert_with(now_ts);
                }
                _ => {}
            }
        }
        self.persist_state(bot_id, &state);
        self.emit();
    }

    pub fn get(&self, bot_id: &str) -> Option<LobbyBot> {
        self.runtime.read().unwrap().bots.get(bot_id).cloned()
    }

    #[allow(dead_code)]
    pub fn list(&self) -> Vec<LobbyBot> {
        let rt = self.runtime.read().unwrap();
        let mut bots: Vec<LobbyBot> = rt.bots.values().cloned().collect();
        bots.sort_by(|a, b| a.created_at.cmp(&b.created_at).then_with(|| a.id.cmp(&b.id)));
        bots
    }

    // -----------------------------------------------------------------------
    // Snapshot JSON (REST + WebSocket)
    // -----------------------------------------------------------------------

    pub fn png_url_for(&self, template_id: &str) -> Option<String> {
        let trimmed = template_id.trim();
        if trimmed.is_empty() {
            return None;
        }
        let bare = trimmed.split(':').last().unwrap_or(trimmed);
        if let Some(resolver) = &self.resolver {
            if let Some(entry) = resolver
                .search_cosmetics(bare, None, false, 8)
                .into_iter()
                .find(|e| e.bare_id.eq_ignore_ascii_case(bare))
            {
                let dir = category_dir_for_entry(&entry.category, &entry.template_id);
                return Some(format!("/api/assets/png/{dir}/{}", entry.bare_id));
            }
        }
        let prefix = trimmed.split(':').next().unwrap_or(trimmed);
        let dir = category_dir_from_prefix(prefix);
        Some(format!("/api/assets/png/{dir}/{bare}"))
    }

    fn bot_json(&self, bot: &LobbyBot, rt: &Runtime) -> Value {
        let now = now_ts();
        let uptime = bot
            .uptime_started_at
            .map(|start| (now - start).max(0))
            .unwrap_or(0);
        let equipped_pngs = json!({
            "outfit": bot.equipped.outfit,
            "outfitUrl": self.png_url_for(&bot.equipped.outfit),
            "backBlingUrl": self.png_url_for(&bot.equipped.back_bling),
            "pickaxeUrl": self.png_url_for(&bot.equipped.pickaxe),
            "emoteUrl": self.png_url_for(&bot.equipped.emote),
            "kicksUrl": self.png_url_for(&bot.equipped.kicks),
            "wrapUrl": self.png_url_for(&bot.equipped.wrap),
        });
        let party_members: Vec<Value> = bot
            .party_id
            .as_ref()
            .and_then(|pid| rt.parties.get(pid))
            .map(|party| {
                party
                    .members
                    .iter()
                    .map(|member| {
                        let bot_member = rt.bots.values().find(|b| &b.account_id == member);
                        json!({
                            "accountId": member,
                            "displayName": bot_member.map(|b| b.display_name.clone()).unwrap_or_else(|| member.clone()),
                            "isBot": bot_member.is_some(),
                            "ready": party.ready.contains(member),
                            "leader": &party.leader == member,
                        })
                    })
                    .collect()
            })
            .unwrap_or_default();
        let friends = rt.friends.get(&bot.id).cloned().unwrap_or_default();
        json!({
            "id": bot.id,
            "mode": bot.mode,
            "accountId": bot.account_id,
            "displayName": bot.display_name,
            "xmppJid": bot.xmpp_jid,
            "ownerUserId": bot.owner_user_id,
            "vaultId": bot.vault_id,
            "state": bot.state,
            "lastError": bot.last_error,
            "equipped": bot.equipped,
            "equippedPngs": equipped_pngs,
            "settings": bot.settings,
            "createdAt": bot.created_at,
            "partyId": bot.party_id,
            "partyMembers": party_members,
            "friends": friends,
            "uptimeSeconds": uptime,
            "liveConnected": false,
            "localOnly": true,
        })
    }

    pub fn snapshot_json(&self) -> Value {
        let rt = self.runtime.read().unwrap();
        let mut bots: Vec<&LobbyBot> = rt.bots.values().collect();
        bots.sort_by(|a, b| a.created_at.cmp(&b.created_at).then_with(|| a.id.cmp(&b.id)));
        let bots_json: Vec<Value> = bots.iter().map(|b| self.bot_json(b, &rt)).collect();
        let mut parties: Vec<&LocalParty> = rt.parties.values().collect();
        parties.sort_by(|a, b| a.id.cmp(&b.id));
        let parties_json: Vec<Value> = parties
            .iter()
            .map(|p| {
                json!({
                    "id": p.id,
                    "leader": p.leader,
                    "members": p.members,
                    "ready": p.ready,
                    "playlist": p.playlist,
                    "botFill": p.bot_fill,
                    "inMatch": p.in_match,
                })
            })
            .collect();
        json!({
            "type": "snapshot",
            "localOnly": true,
            "liveConnected": false,
            "vaultLocked": self.vault_locked(),
            "vaultKeyError": self.vault_key_error,
            "vaultKeyEnv": VAULT_KEY_ENV,
            "platforms": PLATFORMS,
            "playlists": PLAYLISTS,
            "automationModes": AUTOMATION_MODES,
            "chatCommands": chat_help_text(),
            "bots": bots_json,
            "parties": parties_json,
            "activity": rt.activity.iter().cloned().collect::<Vec<String>>(),
        })
    }

    // -----------------------------------------------------------------------
    // Cosmetics catalog + resolution
    // -----------------------------------------------------------------------

    pub fn search_catalog(&self, query: &str, category: Option<&str>, limit: usize) -> Vec<CosmeticHit> {
        let limit = limit.clamp(1, 100);
        let q = query.trim();
        let q_lower = q.to_ascii_lowercase();
        let cat = category.map(|c| c.trim().to_ascii_lowercase()).filter(|c| !c.is_empty() && c != "all");
        let mut hits: Vec<CosmeticHit> = Vec::new();
        let mut seen: Vec<String> = Vec::new();

        let add = |hit: CosmeticHit, hits: &mut Vec<CosmeticHit>, seen: &mut Vec<String>| {
            if seen.iter().any(|s| s.eq_ignore_ascii_case(&hit.template_id)) {
                return;
            }
            seen.push(hit.template_id.clone());
            hits.push(hit);
        };

        if let Some(resolver) = &self.resolver {
            let entries = resolver.search_cosmetics(q, cat.as_deref(), true, limit);
            for entry in entries {
                if is_non_lobby_cosmetic_bare(&entry.bare_id) {
                    continue;
                }
                let dir = category_dir_for_entry(&entry.category, &entry.template_id);
                if let Some(cf) = &cat {
                    if cf.as_str() != dir && !(cf == "kicks" && dir == "shoes") {
                        continue;
                    }
                }
                add(
                    CosmeticHit {
                        png_url: Some(format!("/api/assets/png/{dir}/{}", entry.bare_id)),
                        template_id: entry.template_id.clone(),
                        bare_id: entry.bare_id.clone(),
                        category: dir.to_string(),
                        name: entry.name.clone(),
                    },
                    &mut hits,
                    &mut seen,
                );
            }
        }

        for hit in builtin_catalog() {
            if let Some(cf) = &cat {
                let matches = cf == &hit.category || (cf == "kicks" && hit.category == "shoes");
                if !matches {
                    continue;
                }
            }
            if !q.is_empty()
                && !hit.name.to_ascii_lowercase().contains(&q_lower)
                && !hit.bare_id.to_ascii_lowercase().contains(&q_lower)
                && !hit.template_id.to_ascii_lowercase().contains(&q_lower)
            {
                continue;
            }
            add(hit, &mut hits, &mut seen);
            if hits.len() >= limit {
                break;
            }
        }
        hits.truncate(limit);
        hits
    }

    /// Resolve a name, bare id or template id to a template id for a slot.
    pub fn resolve_cosmetic_query(&self, slot: CosmeticSlot, raw: &str) -> Result<String, String> {
        let trimmed = raw.trim();
        if trimmed.is_empty() {
            return Err("Cosmetic value is empty.".to_string());
        }
        if trimmed.len() > 96
            || !trimmed
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, ' ' | '_' | '-' | '.' | ':' | '\''))
        {
            return Err("Cosmetic value has invalid characters.".to_string());
        }
        let has_space = trimmed.contains(' ');
        if slot == CosmeticSlot::Banner {
            if trimmed.len() > 64 {
                return Err("Banner id is too long.".to_string());
            }
            return Ok(trimmed.to_string());
        }
        let bare_check = trimmed.rsplit(':').next().unwrap_or(trimmed);
        if is_non_lobby_cosmetic_bare(bare_check) {
            return Err(format!("'{trimmed}' is not an item for {}.", slot.key()));
        }
        let expected_prefix = slot.template_prefix().unwrap_or("");
        if !has_space && trimmed.contains(':') {
            let (prefix, _) = trimmed.split_once(':').unwrap_or((trimmed, ""));
            let lower = prefix.to_ascii_lowercase();
            let allowed = match slot {
                CosmeticSlot::Outfit => ["athenacharacter", "athenacommando"].contains(&lower.as_str()),
                CosmeticSlot::BackBling => lower.contains("backpack") || lower.contains("backbling"),
                CosmeticSlot::Pickaxe => lower.contains("pickaxe"),
                CosmeticSlot::Emote => lower.contains("dance") || lower.contains("emote"),
                CosmeticSlot::Kicks => lower.contains("shoes") || lower.contains("kicks"),
                CosmeticSlot::Wrap => lower.contains("wrap"),
                CosmeticSlot::Banner => true,
            };
            if !allowed {
                return Err(format!("'{trimmed}' is not an item for {}.", slot.key()));
            }
            return Ok(trimmed.to_string());
        }
        // Bare Fortnite id (no prefix) -> add the prefix for this slot.
        if !has_space && trimmed.contains('_') && trimmed.chars().any(|c| c.is_ascii_digit()) {
            return Ok(format!("{expected_prefix}:{trimmed}"));
        }
        // Name lookup through the cached catalog, then the built-in seed list.
        let cat = slot.category_dir();
        let hits = self.search_catalog(trimmed, cat, 8);
        if let Some(exact) = hits.iter().find(|h| {
            h.name.eq_ignore_ascii_case(trimmed)
                || h.bare_id.eq_ignore_ascii_case(trimmed)
                || h.template_id.eq_ignore_ascii_case(trimmed)
        }) {
            return Ok(exact.template_id.clone());
        }
        if let Some(first) = hits.first() {
            return Ok(first.template_id.clone());
        }
        Err(format!(
            "No {} cosmetic matched '{trimmed}'. Use a template id such as {expected_prefix}:CID_... or sync the asset catalog first.",
            slot.key()
        ))
    }

    // -----------------------------------------------------------------------
    // Spawning, stopping, deleting
    // -----------------------------------------------------------------------

    pub fn spawn(
        self: &Arc<Self>,
        mode: BotMode,
        display_name: Option<&str>,
        vault_id: Option<&str>,
        preset_id: Option<&str>,
        owner: Option<&str>,
    ) -> Result<LobbyBot, String> {
        let short = short_id();
        let (account_id, xmpp_jid, resolved_vault_id, base_name) = match mode {
            BotMode::Virtual => (
                format!("bot_{short}"),
                format!("bot_{short}@projectr.local"),
                None,
                None,
            ),
            BotMode::Linked => {
                let vid = vault_id
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .ok_or("vaultId is required for linked mode.")?;
                let record = self.vault_record(vid)?;
                let value = self.decrypt_vault_record(&record).map_err(|e| {
                    format!("Cannot use vault entry '{}': {e}", record.label)
                })?;
                (
                    record.account_id.clone(),
                    format!("{}@projectr.local", record.account_id),
                    Some(vid.to_string()),
                    Some((record.label.clone(), value.account_id)),
                )
            }
        };
        let _ = &base_name;
        let default_name = match &base_name {
            Some((label, _)) => format!("Linked {}", label.chars().take(24).collect::<String>()),
            None => format!("ProjectR Bot {}", short[..4].to_ascii_uppercase()),
        };
        let name = match display_name.map(str::trim).filter(|s| !s.is_empty()) {
            Some(raw) => sanitize_display_name(raw)?,
            None => sanitize_display_name(&default_name)?,
        };

        let mut equipped = EquippedCosmetics::default();
        let mut settings = BotSettings::default();
        if let Some(pid) = preset_id.map(str::trim).filter(|s| !s.is_empty()) {
            let preset = self.preset_lookup(pid)?;
            equipped = preset.cosmetics;
            if let Some(preset_settings) = preset.settings {
                settings = preset_settings;
            }
        }

        let now = now_ts();
        let bot = LobbyBot {
            id: format!("lb_{}", short_id()),
            mode,
            account_id,
            display_name: name,
            xmpp_jid,
            owner_user_id: owner.map(str::trim).filter(|s| !s.is_empty()).map(str::to_string),
            vault_id: resolved_vault_id,
            state: BotState::Authenticating,
            last_error: None,
            equipped,
            settings,
            created_at: now_rfc3339(),
            party_id: None,
            uptime_started_at: Some(now),
            local_session_expires_at: now + 60,
            retry_at: 0,
        };
        self.persist_bot(&bot)?;
        {
            let mut rt = self.runtime.write().unwrap();
            rt.bots.insert(bot.id.clone(), bot.clone());
        }
        self.set_state(&bot.id, BotState::IdleInLobby, None);
        self.push_activity(format!(
            "{} spawned in {} mode (local backend only).",
            bot.display_name,
            bot.mode.as_str()
        ));
        self.broadcast_presence(&bot.id);
        self.ensure_worker(&bot.id);
        self.get(&bot.id).ok_or_else(|| "Bot vanished after spawn.".to_string())
    }

    pub fn stop(&self, bot_id: &str) -> Result<LobbyBot, String> {
        let bot = self
            .get(bot_id)
            .ok_or_else(|| "Unknown bot id.".to_string())?;
        let party_id = bot.party_id.clone();
        if party_id.is_some() {
            let _ = self.party_action(bot_id, "leave", None, None);
        }
        self.set_state(bot_id, BotState::Offline, None);
        self.push_activity(format!("{} stopped.", bot.display_name));
        self.get(bot_id).ok_or_else(|| "Unknown bot id.".to_string())
    }

    pub fn resume(self: &Arc<Self>, bot_id: &str) -> Result<LobbyBot, String> {
        let bot = self.get(bot_id).ok_or_else(|| "Unknown bot id.".to_string())?;
        if bot.state == BotState::Offline {
            self.set_state(bot_id, BotState::Authenticating, None);
            self.push_activity(format!("{} restarting on the local backend.", bot.display_name));
            self.ensure_worker(bot_id);
        }
        self.get(bot_id).ok_or_else(|| "Unknown bot id.".to_string())
    }

    pub fn remove(&self, bot_id: &str) -> Result<(), String> {
        let bot = self.get(bot_id).ok_or_else(|| "Unknown bot id.".to_string())?;
        if bot.party_id.is_some() {
            let _ = self.party_action(bot_id, "leave", None, None);
        }
        if let Some(stop) = self.workers.lock().unwrap().remove(bot_id) {
            let _ = stop.send(());
        }
        {
            let mut rt = self.runtime.write().unwrap();
            rt.bots.remove(bot_id);
            rt.friends.remove(bot_id);
        }
        {
            let conn = self.db.lock().unwrap();
            conn.execute("DELETE FROM lobby_bots WHERE id = ?1", params![bot_id])
                .map_err(|e| format!("Failed deleting bot: {e}"))?;
        }
        self.push_activity(format!("{} deleted.", bot.display_name));
        Ok(())
    }

    // -----------------------------------------------------------------------
    // Worker pool (async Tokio tasks)
    // -----------------------------------------------------------------------

    fn ensure_worker(self: &Arc<Self>, bot_id: &str) {
        if tokio::runtime::Handle::try_current().is_err() {
            return;
        }
        let mut workers = self.workers.lock().unwrap();
        if workers.contains_key(bot_id) {
            return;
        }
        let (stop_tx, stop_rx) = oneshot::channel();
        workers.insert(bot_id.to_string(), stop_tx);
        drop(workers);
        let manager = self.clone();
        let id = bot_id.to_string();
        tokio::spawn(async move {
            manager.run_worker(id, stop_rx).await;
        });
    }

    async fn run_worker(self: Arc<Self>, bot_id: String, mut stop_rx: oneshot::Receiver<()>) {
        let mut ticker = tokio::time::interval(std::time::Duration::from_millis(1200));
        loop {
            tokio::select! {
                _ = &mut stop_rx => break,
                _ = ticker.tick() => {
                    let Some(bot) = self.get(&bot_id) else { break };
                    match bot.state {
                        BotState::Offline => break,
                        BotState::Authenticating => {
                            // Local session handshake: issue a short-lived local session.
                            {
                                let mut rt = self.runtime.write().unwrap();
                                if let Some(b) = rt.bots.get_mut(&bot_id) {
                                    b.local_session_expires_at = now_ts() + 3600;
                                    b.last_error = None;
                                }
                            }
                            self.set_state(&bot_id, BotState::IdleInLobby, None);
                        }
                        BotState::Error => {
                            if now_ts() >= bot.retry_at {
                                self.push_activity(format!(
                                    "{} retrying local session after an error.",
                                    bot.display_name
                                ));
                                self.set_state(&bot_id, BotState::Authenticating, None);
                            }
                        }
                        _ => {
                            // Refresh the local session before it expires (no live OAuth here).
                            if bot.local_session_expires_at <= now_ts() {
                                let mut rt = self.runtime.write().unwrap();
                                if let Some(b) = rt.bots.get_mut(&bot_id) {
                                    b.local_session_expires_at = now_ts() + 3600;
                                }
                            }
                        }
                    }
                }
            }
        }
        self.workers.lock().unwrap().remove(&bot_id);
    }

    /// Mark a bot as failed. The worker retries with exponential backoff (2s, 4s, ... up to 60s).
    #[allow(dead_code)]
    pub fn mark_error(&self, bot_id: &str, message: &str) {
        let failures = {
            let mut counts = self.retry_counts.lock().unwrap();
            let c = counts.entry(bot_id.to_string()).or_insert(0);
            *c = c.saturating_add(1);
            *c
        };
        let backoff = 2u64.saturating_pow(failures.min(5)).min(60) as i64;
        {
            let mut rt = self.runtime.write().unwrap();
            if let Some(b) = rt.bots.get_mut(bot_id) {
                b.retry_at = now_ts() + backoff;
            }
        }
        self.set_state(bot_id, BotState::Error, Some(message.to_string()));
    }

    // -----------------------------------------------------------------------
    // Cosmetics + settings updates
    // -----------------------------------------------------------------------

    pub fn set_cosmetic(&self, bot_id: &str, slot: CosmeticSlot, raw: &str) -> Result<LobbyBot, String> {
        let bot = self.get(bot_id).ok_or_else(|| "Unknown bot id.".to_string())?;
        let value = if raw.trim().is_empty() {
            String::new()
        } else {
            self.resolve_cosmetic_query(slot, raw)?
        };
        let updated = {
            let mut rt = self.runtime.write().unwrap();
            let b = rt.bots.get_mut(bot_id).ok_or_else(|| "Unknown bot id.".to_string())?;
            b.equipped.set(slot, value.clone());
            b.clone()
        };
        self.persist_equipped(&updated);
        self.push_activity(format!(
            "{} changed {} -> {}.",
            bot.display_name,
            slot.key(),
            if value.is_empty() { "(none)" } else { value.as_str() }
        ));
        self.broadcast_presence(bot_id);
        self.get(bot_id).ok_or_else(|| "Unknown bot id.".to_string())
    }

    pub fn patch_cosmetics(&self, bot_id: &str, payload: &Value) -> Result<LobbyBot, String> {
        let obj = payload
            .as_object()
            .ok_or_else(|| "Cosmetics payload must be a JSON object.".to_string())?;
        if obj.is_empty() {
            return Err("No cosmetic fields were sent.".to_string());
        }
        let mut parsed: Vec<(CosmeticSlot, String)> = Vec::new();
        for (key, value) in obj {
            let slot = CosmeticSlot::parse(key)
                .ok_or_else(|| format!("Unknown cosmetic field '{key}'."))?;
            let raw = value
                .as_str()
                .ok_or_else(|| format!("Cosmetic field '{key}' must be a string."))?;
            // Validate every field first so a bad value does not leave a half-applied update.
            let resolved = if raw.trim().is_empty() {
                String::new()
            } else {
                self.resolve_cosmetic_query(slot, raw)?
            };
            parsed.push((slot, resolved));
        }
        let bot = self.get(bot_id).ok_or_else(|| "Unknown bot id.".to_string())?;
        let updated = {
            let mut rt = self.runtime.write().unwrap();
            let b = rt.bots.get_mut(bot_id).ok_or_else(|| "Unknown bot id.".to_string())?;
            for (slot, value) in &parsed {
                b.equipped.set(*slot, value.clone());
            }
            b.clone()
        };
        self.persist_equipped(&updated);
        let summary: Vec<String> = parsed
            .iter()
            .map(|(s, v)| format!("{}={}", s.key(), if v.is_empty() { "(none)" } else { v.as_str() }))
            .collect();
        self.push_activity(format!("{} updated cosmetics: {}.", bot.display_name, summary.join(", ")));
        self.broadcast_presence(bot_id);
        self.get(bot_id).ok_or_else(|| "Unknown bot id.".to_string())
    }

    pub fn patch_settings(&self, bot_id: &str, payload: &Value) -> Result<LobbyBot, String> {
        let obj = payload
            .as_object()
            .ok_or_else(|| "Settings payload must be a JSON object.".to_string())?;
        if obj.is_empty() {
            return Err("No settings were sent.".to_string());
        }
        let bot = self.get(bot_id).ok_or_else(|| "Unknown bot id.".to_string())?;
        let mut next = bot.settings.clone();
        for (key, value) in obj {
            match key.as_str() {
                "mode" => {
                    let raw = value.as_str().ok_or("mode must be a string.")?.trim().to_ascii_lowercase();
                    if !AUTOMATION_MODES.contains(&raw.as_str()) {
                        return Err(format!("Unknown mode '{raw}'. Use bot_lobby, stay_in_match or afkhub."));
                    }
                    next.auto_leave_on_launch = raw == "bot_lobby";
                    next.mode = raw;
                }
                "autoAcceptFriends" => next.auto_accept_friends = value.as_bool().ok_or("autoAcceptFriends must be true or false.")?,
                "autoAcceptInvites" => next.auto_accept_invites = value.as_bool().ok_or("autoAcceptInvites must be true or false.")?,
                "autoLeaveOnLaunch" => {
                    let on = value.as_bool().ok_or("autoLeaveOnLaunch must be true or false.")?;
                    next.auto_leave_on_launch = on;
                    next.mode = if on {
                        "bot_lobby".to_string()
                    } else if next.mode == "bot_lobby" {
                        "stay_in_match".to_string()
                    } else {
                        next.mode.clone()
                    };
                }
                "playlist" => {
                    let raw = value.as_str().ok_or("playlist must be a string.")?.trim().to_string();
                    if !PLAYLISTS.contains(&raw.as_str()) {
                        return Err(format!("Unknown playlist '{raw}'. Allowed: {}.", PLAYLISTS.join(", ")));
                    }
                    next.playlist = raw;
                }
                "botFill" => {
                    let n = value.as_i64().ok_or("botFill must be a number.")?;
                    if !(0..=99).contains(&n) {
                        return Err("botFill must be between 0 and 99.".to_string());
                    }
                    next.bot_fill = n as u32;
                }
                "level" => {
                    let n = value.as_i64().ok_or("level must be a number.")?;
                    if !(1..=1000).contains(&n) {
                        return Err("level must be between 1 and 1000.".to_string());
                    }
                    next.level = n as u32;
                }
                "crowns" => {
                    let n = value.as_i64().ok_or("crowns must be a number.")?;
                    if !(0..=9999).contains(&n) {
                        return Err("crowns must be between 0 and 9999.".to_string());
                    }
                    next.crowns = n as u32;
                }
                "platform" => {
                    let raw = value.as_str().ok_or("platform must be a string.")?.trim().to_ascii_uppercase();
                    if !PLATFORMS.contains(&raw.as_str()) {
                        return Err(format!("Unknown platform '{raw}'. Allowed: {}.", PLATFORMS.join(", ")));
                    }
                    next.platform = raw;
                }
                "whitelist" => {
                    let arr = value.as_array().ok_or("whitelist must be an array of names.")?;
                    if arr.len() > 64 {
                        return Err("whitelist can hold at most 64 names.".to_string());
                    }
                    let mut names: Vec<String> = Vec::new();
                    for item in arr {
                        let raw = item.as_str().ok_or("whitelist entries must be strings.")?.trim();
                        if raw.is_empty() || raw.len() > 32 || !raw.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-' | b'.')) {
                            return Err(format!("Invalid whitelist entry '{raw}'."));
                        }
                        if !names.iter().any(|n| n.eq_ignore_ascii_case(raw)) {
                            names.push(raw.to_string());
                        }
                    }
                    next.whitelist = names;
                }
                "partyPin" => {
                    let raw = value.as_str().ok_or("partyPin must be a string.")?.trim();
                    if !raw.is_empty() && (raw.len() < 4 || raw.len() > 8 || !raw.bytes().all(|b| b.is_ascii_digit())) {
                        return Err("partyPin must be empty or 4 to 8 digits.".to_string());
                    }
                    next.party_pin = raw.to_string();
                }
                other => {
                    return Err(format!(
                        "Unknown setting '{other}'. Allowed: mode, autoAcceptFriends, autoAcceptInvites, autoLeaveOnLaunch, playlist, botFill, level, crowns, platform, whitelist, partyPin."
                    ));
                }
            }
        }
        let updated = {
            let mut rt = self.runtime.write().unwrap();
            let cloned = {
                let b = rt.bots.get_mut(bot_id).ok_or_else(|| "Unknown bot id.".to_string())?;
                b.settings = next.clone();
                b.clone()
            };
            // Private-server playlist sync for any party the bot is already in.
            if let Some(pid) = cloned.party_id.clone() {
                if let Some(party) = rt.parties.get_mut(&pid) {
                    party.playlist = next.playlist.clone();
                    party.bot_fill = next.bot_fill;
                }
            }
            cloned
        };
        self.persist_settings(&updated);
        self.push_activity(format!(
            "{} settings updated (mode={}, level={}, crowns={}, platform={}).",
            bot.display_name, next.mode, next.level, next.crowns, next.platform
        ));
        self.broadcast_presence(bot_id);
        self.get(bot_id).ok_or_else(|| "Unknown bot id.".to_string())
    }

    // -----------------------------------------------------------------------
    // Local party engine + automation
    // -----------------------------------------------------------------------

    fn find_or_create_party(rt: &mut Runtime, leader: &str, bot_account: &str) -> String {
        if let Some(party) = rt.parties.values_mut().find(|p| p.leader == leader) {
            let id = party.id.clone();
            if !party.members.iter().any(|m| m == leader) {
                party.members.push(leader.to_string());
            }
            return id;
        }
        // Join an existing party where the target is a member (not the leader).
        if let Some(party) = rt
            .parties
            .values_mut()
            .find(|p| p.members.iter().any(|m| m == leader))
        {
            return party.id.clone();
        }
        let id = format!("party_{}", short_id());
        let _ = bot_account;
        rt.parties.insert(
            id.clone(),
            LocalParty {
                id: id.clone(),
                leader: leader.to_string(),
                members: vec![leader.to_string()],
                ready: Vec::new(),
                playlist: "Playlist_DefaultSolo".to_string(),
                bot_fill: 99,
                in_match: false,
            },
        );
        id
    }

    fn leave_party_locked(rt: &mut Runtime, bot_id: &str, bot_account: &str, bot_name: &str, pid: &str) -> String {
        let mut disbanded = false;
        if let Some(party) = rt.parties.get_mut(pid) {
            party.members.retain(|m| m != bot_account);
            party.ready.retain(|m| m != bot_account);
            if party.members.is_empty() {
                disbanded = true;
            } else if party.leader == bot_account {
                party.leader = party.members[0].clone();
            }
        } else {
            disbanded = true;
        }
        if disbanded {
            rt.parties.remove(pid);
        }
        if let Some(b) = rt.bots.get_mut(bot_id) {
            b.party_id = None;
            if b.state != BotState::Offline {
                b.state = BotState::IdleInLobby;
            }
        }
        format!("{bot_name} left party {pid}.")
    }

    fn whitelist_allows(settings: &BotSettings, from_account: &str, from_name: Option<&str>) -> bool {
        if settings.whitelist.is_empty() {
            return true;
        }
        settings.whitelist.iter().any(|entry| {
            entry.eq_ignore_ascii_case(from_account)
                || from_name
                    .map(|n| entry.eq_ignore_ascii_case(n))
                    .unwrap_or(false)
        })
    }

    pub fn party_action(
        &self,
        bot_id: &str,
        action: &str,
        target: Option<&str>,
        actor: Option<&str>,
    ) -> Result<Value, String> {
        let action_l = action.trim().to_ascii_lowercase();
        let actor_acc = actor
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or("local_player")
            .to_string();
        let mut notes: Vec<String> = Vec::new();
        let persist: Option<(BotState, String)>;
        {
            let mut rt = self.runtime.write().unwrap();
            let bot = rt
                .bots
                .get(bot_id)
                .cloned()
                .ok_or_else(|| "Unknown bot id.".to_string())?;
            if bot.state == BotState::Offline {
                return Err("Bot is offline. Start it first.".to_string());
            }
            match action_l.as_str() {
                "join" => {
                    let leader = target
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .map(str::to_string)
                        .unwrap_or_else(|| actor_acc.clone());
                    if let Some(old_pid) = bot.party_id.clone() {
                        let note = Self::leave_party_locked(&mut rt, bot_id, &bot.account_id, &bot.display_name, &old_pid);
                        notes.push(note);
                    }
                    let pid = Self::find_or_create_party(&mut rt, &leader, &bot.account_id);
                    for party in rt.parties.values_mut() {
                        if party.id != pid {
                            party.members.retain(|m| m != &bot.account_id);
                            party.ready.retain(|m| m != &bot.account_id);
                        }
                    }
                    {
                        let party = rt.parties.get_mut(&pid).ok_or("Party not found.")?;
                        if !party.members.contains(&bot.account_id) {
                            party.members.push(bot.account_id.clone());
                        }
                        party.playlist = bot.settings.playlist.clone();
                        party.bot_fill = bot.settings.bot_fill;
                        party.in_match = false;
                    }
                    if let Some(b) = rt.bots.get_mut(bot_id) {
                        b.party_id = Some(pid.clone());
                        b.state = BotState::InParty;
                        b.uptime_started_at.get_or_insert_with(now_ts);
                    }
                    notes.push(format!(
                        "{} joined party {pid} (leader {leader}, playlist {}, AI fill {}).",
                        bot.display_name, bot.settings.playlist, bot.settings.bot_fill
                    ));
                    persist = Some((BotState::InParty, pid));
                }
                "leave" => {
                    if let Some(pid) = bot.party_id.clone() {
                        notes.push(Self::leave_party_locked(&mut rt, bot_id, &bot.account_id, &bot.display_name, &pid));
                    } else {
                        notes.push(format!("{} is not in a party.", bot.display_name));
                    }
                    persist = Some((BotState::IdleInLobby, String::new()));
                }
                "ready" | "unready" => {
                    let pid = bot.party_id.clone().ok_or("Bot is not in a party.")?;
                    let is_ready = action_l == "ready";
                    {
                        let party = rt.parties.get_mut(&pid).ok_or("Party not found.")?;
                        if is_ready {
                            if !party.ready.contains(&bot.account_id) {
                                party.ready.push(bot.account_id.clone());
                            }
                        } else {
                            party.ready.retain(|m| m != &bot.account_id);
                        }
                    }
                    let state = if is_ready { BotState::Ready } else { BotState::InParty };
                    if let Some(b) = rt.bots.get_mut(bot_id) {
                        b.state = state.clone();
                    }
                    notes.push(format!(
                        "{} is {}.",
                        bot.display_name,
                        if is_ready { "ready" } else { "not ready" }
                    ));
                    persist = Some((state, pid));
                }
                "promote" => {
                    let pid = bot.party_id.clone().ok_or("Bot is not in a party.")?;
                    let new_leader = target
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .map(str::to_string)
                        .unwrap_or_else(|| bot.account_id.clone());
                    {
                        let party = rt.parties.get_mut(&pid).ok_or("Party not found.")?;
                        if !party.members.iter().any(|m| m == &new_leader) {
                            return Err("Target is not in the bot's party.".to_string());
                        }
                        party.leader = new_leader.clone();
                    }
                    notes.push(format!("{} promoted {new_leader} to party leader.", bot.display_name));
                    persist = Some((bot.state.clone(), pid));
                }
                "kick" => {
                    let pid = bot.party_id.clone().ok_or("Bot is not in a party.")?;
                    let target_acc = target
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .ok_or("kick needs a target account id.")?
                        .to_string();
                    {
                        let party = rt.parties.get_mut(&pid).ok_or("Party not found.")?;
                        if party.leader != bot.account_id {
                            return Err("Only the party leader can kick members.".to_string());
                        }
                        if target_acc == party.leader {
                            return Err("The leader cannot kick themselves.".to_string());
                        }
                        if !party.members.iter().any(|m| m == &target_acc) {
                            return Err("Target is not in the bot's party.".to_string());
                        }
                        party.members.retain(|m| m != &target_acc);
                        party.ready.retain(|m| m != &target_acc);
                    }
                    if let Some(other) = rt.bots.values_mut().find(|b| b.account_id == target_acc) {
                        other.party_id = None;
                        if other.state != BotState::Offline {
                            other.state = BotState::IdleInLobby;
                        }
                    }
                    notes.push(format!("{} kicked {target_acc} from party {pid}.", bot.display_name));
                    persist = Some((bot.state.clone(), pid));
                }
                other => {
                    return Err(format!(
                        "Unknown party action '{other}'. Use ready, unready, leave, promote, kick or join."
                    ));
                }
            }
        }
        if let Some((state, _pid)) = persist {
            self.persist_state(bot_id, &state);
        }
        for note in &notes {
            self.push_activity(note.clone());
        }
        self.broadcast_presence(bot_id);
        self.emit();
        Ok(self.snapshot_json())
    }

    /// Local event: a friend request arrives for the bot.
    pub fn on_friend_request(&self, bot_id: &str, from_account: &str, from_name: Option<&str>) -> Result<Value, String> {
        let from = from_account.trim();
        if from.is_empty() || !is_safe_token(from) {
            return Err("fromAccount is invalid.".to_string());
        }
        let bot = self.get(bot_id).ok_or_else(|| "Unknown bot id.".to_string())?;
        let allowed = Self::whitelist_allows(&bot.settings, from, from_name);
        let accepted = bot.settings.auto_accept_friends && allowed;
        let note = if accepted {
            let mut rt = self.runtime.write().unwrap();
            let list = rt.friends.entry(bot_id.to_string()).or_default();
            if !list.iter().any(|f| f.eq_ignore_ascii_case(from)) {
                list.push(from.to_string());
            }
            format!("{} accepted friend request from {from}.", bot.display_name)
        } else if !allowed {
            format!("{} ignored friend request from non-whitelisted {from}.", bot.display_name)
        } else {
            format!("{} left friend request from {from} pending (auto-accept is off).", bot.display_name)
        };
        self.push_activity(note.clone());
        Ok(json!({ "ok": true, "accepted": accepted, "detail": note, "snapshot": self.snapshot_json() }))
    }

    /// Local event: a party invite arrives for the bot.
    pub fn on_party_invite(&self, bot_id: &str, from_account: &str, from_name: Option<&str>) -> Result<Value, String> {
        let from = from_account.trim();
        if from.is_empty() || !is_safe_token(from) {
            return Err("fromAccount is invalid.".to_string());
        }
        let bot = self.get(bot_id).ok_or_else(|| "Unknown bot id.".to_string())?;
        if bot.state == BotState::Offline {
            return Err("Bot is offline. Start it first.".to_string());
        }
        let allowed = Self::whitelist_allows(&bot.settings, from, from_name);
        if !bot.settings.auto_accept_invites {
            let note = format!("{} left party invite from {from} pending (auto-accept is off).", bot.display_name);
            self.push_activity(note.clone());
            return Ok(json!({ "ok": true, "accepted": false, "detail": note, "snapshot": self.snapshot_json() }));
        }
        if !allowed {
            let note = format!("{} declined party invite from non-whitelisted {from}.", bot.display_name);
            self.push_activity(note.clone());
            return Ok(json!({ "ok": true, "accepted": false, "detail": note, "snapshot": self.snapshot_json() }));
        }
        self.party_action(bot_id, "join", Some(from), Some(from))?;
        let note = format!("{} auto-accepted the party invite from {from}.", bot.display_name);
        self.push_activity(note.clone());
        Ok(json!({ "ok": true, "accepted": true, "detail": note, "snapshot": self.snapshot_json() }))
    }

    /// Local event: the match launches for the party the bot is in.
    pub fn on_match_launch(&self, bot_id: &str) -> Result<Value, String> {
        let bot = self.get(bot_id).ok_or_else(|| "Unknown bot id.".to_string())?;
        if bot.state == BotState::Offline {
            return Err("Bot is offline. Start it first.".to_string());
        }
        let note;
        let mut state = bot.state.clone();
        if let Some(pid) = bot.party_id.clone() {
            {
                let mut rt = self.runtime.write().unwrap();
                if let Some(party) = rt.parties.get_mut(&pid) {
                    party.in_match = true;
                    party.ready.clear();
                }
            }
            if bot.settings.auto_leave_on_launch {
                {
                    let mut rt = self.runtime.write().unwrap();
                    let left = Self::leave_party_locked(&mut rt, bot_id, &bot.account_id, &bot.display_name, &pid);
                    rt.bots
                        .get_mut(bot_id)
                        .map(|b| b.state = BotState::IdleInLobby);
                    let _ = left;
                }
                state = BotState::IdleInLobby;
                note = format!(
                    "{} left party {pid} when the match launched and returned to IdleInLobby (bot lobby mode).",
                    bot.display_name
                );
            } else {
                note = format!(
                    "{} stays in party {pid} for the match ({} mode).",
                    bot.display_name, bot.settings.mode
                );
                let mut rt = self.runtime.write().unwrap();
                if let Some(b) = rt.bots.get_mut(bot_id) {
                    b.state = BotState::InMatch;
                }
            }
        } else {
            if bot.settings.auto_leave_on_launch {
                note = format!("{} saw a match launch with no party; staying idle.", bot.display_name);
            } else {
                note = format!("{} entered the match ({} mode).", bot.display_name, bot.settings.mode);
                {
                    let mut rt = self.runtime.write().unwrap();
                    if let Some(b) = rt.bots.get_mut(bot_id) {
                        b.state = BotState::InMatch;
                    }
                }
            }
        }
        self.persist_state(bot_id, &state);
        self.push_activity(note.clone());
        self.broadcast_presence(bot_id);
        Ok(json!({ "ok": true, "detail": note, "snapshot": self.snapshot_json() }))
    }

    pub fn randomize_flex(&self, bot_id: &str) -> Result<LobbyBot, String> {
        let bot = self.get(bot_id).ok_or_else(|| "Unknown bot id.".to_string())?;
        let outfits = self.search_catalog("", Some("outfits"), 40);
        let emotes = self.search_catalog("", Some("emotes"), 20);
        if outfits.is_empty() {
            return Err("No outfits are available in the catalog yet.".to_string());
        }
        let seed = (now_ts() as usize).wrapping_add(bot.display_name.len() * 31);
        let outfit = &outfits[seed % outfits.len()];
        let emote = if emotes.is_empty() { None } else { Some(&emotes[seed % emotes.len()]) };
        let updated = {
            let mut rt = self.runtime.write().unwrap();
            let b = rt.bots.get_mut(bot_id).ok_or_else(|| "Unknown bot id.".to_string())?;
            b.equipped.outfit = outfit.template_id.clone();
            if let Some(e) = emote {
                b.equipped.emote = e.template_id.clone();
            }
            b.clone()
        };
        self.persist_equipped(&updated);
        self.push_activity(format!(
            "{} randomized flex: {} ({}){}.",
            bot.display_name,
            outfit.name,
            outfit.template_id,
            emote.map(|e| format!(", emote {}", e.name)).unwrap_or_default()
        ));
        self.broadcast_presence(bot_id);
        self.get(bot_id).ok_or_else(|| "Unknown bot id.".to_string())
    }

    // -----------------------------------------------------------------------
    // In-game party chat / whisper commands
    // -----------------------------------------------------------------------

    fn pick_bot_for_chat(&self, from_account: &str) -> Option<String> {
        let rt = self.runtime.read().unwrap();
        if let Some(b) = rt.bots.values().find(|b| b.account_id == from_account) {
            return Some(b.id.clone());
        }
        let mut in_party: Vec<&LobbyBot> = rt
            .bots
            .values()
            .filter(|b| {
                b.party_id
                    .as_ref()
                    .and_then(|pid| rt.parties.get(pid))
                    .map(|p| p.members.iter().any(|m| m == from_account))
                    .unwrap_or(false)
            })
            .collect();
        in_party.sort_by(|a, b| a.created_at.cmp(&b.created_at));
        if let Some(b) = in_party.first() {
            return Some(b.id.clone());
        }
        let mut active: Vec<&LobbyBot> = rt.bots.values().filter(|b| b.state != BotState::Offline).collect();
        active.sort_by(|a, b| b.created_at.cmp(&a.created_at));
        active.first().map(|b| b.id.clone())
    }

    /// Handle a chat line from local XMPP (or the web chat box). Returns a reply, if any.
    pub fn handle_chat_line(&self, from_account: &str, line: &str) -> Option<String> {
        let from = from_account.trim();
        if from.is_empty() {
            return None;
        }
        let trimmed = line.trim();
        if trimmed.is_empty() {
            return None;
        }
        let Some(cmd) = parse_chat_command(trimmed) else {
            if trimmed.starts_with('!') {
                return Some(format!("Unknown command '{trimmed}'. {}", chat_help_text()));
            }
            // Plain chat: show it in the local party feed only.
            self.push_activity(format!("{from}: {trimmed}"));
            return None;
        };
        let bot_id = match self.pick_bot_for_chat(from) {
            Some(id) => id,
            None => return Some("No active lobby bot is available on this backend.".to_string()),
        };
        match self.apply_chat_command(&bot_id, cmd) {
            Ok(reply) => Some(reply),
            Err(e) => Some(format!("Bot command failed: {e}")),
        }
    }

    /// Apply a chat command to a specific bot (used by the web chat box).
    pub fn chat_with_bot(&self, bot_id: &str, from_account: &str, message: &str) -> Result<Option<String>, String> {
        let _ = self.get(bot_id).ok_or_else(|| "Unknown bot id.".to_string())?;
        let trimmed = message.trim();
        if trimmed.is_empty() {
            return Err("Message is empty.".to_string());
        }
        let from = if from_account.trim().is_empty() { "local_player" } else { from_account.trim() };
        let Some(cmd) = parse_chat_command(trimmed) else {
            if trimmed.starts_with('!') {
                return Ok(Some(format!("Unknown command '{trimmed}'. {}", chat_help_text())));
            }
            self.push_activity(format!("{from} -> party: {trimmed}"));
            return Ok(None);
        };
        self.apply_chat_command(bot_id, cmd).map(Some)
    }

    pub fn apply_chat_command(&self, bot_id: &str, cmd: ChatCommand) -> Result<String, String> {
        let bot = self.get(bot_id).ok_or_else(|| "Unknown bot id.".to_string())?;
        if bot.state == BotState::Offline {
            return Err("Bot is offline. Start it first.".to_string());
        }
        let reply = match cmd {
            ChatCommand::Skin(q) => {
                let b = self.set_cosmetic(bot_id, CosmeticSlot::Outfit, &q)?;
                format!("{} equipped outfit {}.", b.display_name, b.equipped.outfit)
            }
            ChatCommand::Backpack(q) => {
                let b = self.set_cosmetic(bot_id, CosmeticSlot::BackBling, &q)?;
                format!("{} equipped back bling {}.", b.display_name, b.equipped.back_bling)
            }
            ChatCommand::Pickaxe(q) => {
                let b = self.set_cosmetic(bot_id, CosmeticSlot::Pickaxe, &q)?;
                format!("{} equipped pickaxe {}.", b.display_name, b.equipped.pickaxe)
            }
            ChatCommand::Emote(q) => {
                let b = self.set_cosmetic(bot_id, CosmeticSlot::Emote, &q)?;
                format!("{} equipped emote {}.", b.display_name, b.equipped.emote)
            }
            ChatCommand::StopEmote => {
                let b = self.set_cosmetic(bot_id, CosmeticSlot::Emote, "")?;
                format!("{} cleared the emote.", b.display_name)
            }
            ChatCommand::Kicks(q) => {
                let b = self.set_cosmetic(bot_id, CosmeticSlot::Kicks, &q)?;
                format!("{} equipped kicks {}.", b.display_name, b.equipped.kicks)
            }
            ChatCommand::Wrap(q) => {
                let b = self.set_cosmetic(bot_id, CosmeticSlot::Wrap, &q)?;
                format!("{} equipped wrap {}.", b.display_name, b.equipped.wrap)
            }
            ChatCommand::Level(n) => {
                let b = self.patch_settings(bot_id, &json!({ "level": n }))?;
                format!("{} level set to {}.", b.display_name, b.settings.level)
            }
            ChatCommand::Crowns(n) => {
                let b = self.patch_settings(bot_id, &json!({ "crowns": n }))?;
                format!("{} crown wins set to {}.", b.display_name, b.settings.crowns)
            }
            ChatCommand::Platform(p) => {
                let b = self.patch_settings(bot_id, &json!({ "platform": p }))?;
                format!("{} platform set to {}.", b.display_name, b.settings.platform)
            }
            ChatCommand::Ready => {
                self.party_action(bot_id, "ready", None, None)?;
                format!("{} is ready.", bot.display_name)
            }
            ChatCommand::Unready => {
                self.party_action(bot_id, "unready", None, None)?;
                format!("{} is not ready.", bot.display_name)
            }
            ChatCommand::Leave => {
                self.party_action(bot_id, "leave", None, None)?;
                format!("{} left the party.", bot.display_name)
            }
            ChatCommand::Promote(target) => {
                self.party_action(bot_id, "promote", target.as_deref(), None)?;
                format!("{} updated the party leader.", bot.display_name)
            }
            ChatCommand::Kick(target) => {
                self.party_action(bot_id, "kick", Some(&target), None)?;
                format!("{} kicked {target}.", bot.display_name)
            }
            ChatCommand::Playlist(arg) => {
                let playlist = match arg.trim().to_ascii_lowercase().as_str() {
                    "solo" => "Playlist_DefaultSolo",
                    "duo" => "Playlist_DefaultDuo",
                    "trio" => "Playlist_DefaultTrio",
                    "squad" => "Playlist_DefaultSquad",
                    "zerobuild" | "nobuild" => "Playlist_NoBuildBR_Duo",
                    "reload" => "Playlist_Reload_Duo",
                    "og" => "Playlist_PlaygroundV2",
                    other => return Err(format!("Unknown playlist '{other}'. Use solo, duo, trio, squad, zerobuild, reload or og.")),
                };
                let b = self.patch_settings(bot_id, &json!({ "playlist": playlist }))?;
                format!("{} private-server playlist set to {}.", b.display_name, b.settings.playlist)
            }
            ChatCommand::PresetSave(name) => {
                let preset = self.preset_save(&name, bot.equipped.clone(), Some(bot.settings.clone()))?;
                format!("Saved preset '{}' ({}).", preset.name, preset.id)
            }
            ChatCommand::PresetLoad(name) => {
                let preset = self.preset_lookup(&name)?;
                let updated = {
                    let mut rt = self.runtime.write().unwrap();
                    let b = rt.bots.get_mut(bot_id).ok_or_else(|| "Unknown bot id.".to_string())?;
                    b.equipped = preset.cosmetics.clone();
                    if let Some(s) = preset.settings.clone() {
                        b.settings = s;
                    }
                    b.clone()
                };
                self.persist_equipped(&updated);
                self.persist_settings(&updated);
                self.push_activity(format!("{} loaded preset '{}'.", bot.display_name, preset.name));
                self.broadcast_presence(bot_id);
                format!("Loaded preset '{}'.", preset.name)
            }
            ChatCommand::Help => chat_help_text().to_string(),
        };
        Ok(reply)
    }

    pub fn send_xmpp(&self, stanza: &str) {
        if let Some(tx) = &self.xmpp_tx {
            let _ = tx.send(stanza.to_string());
        }
    }

    /// Push the bot's local presence + party meta to the local XMPP bridge.
    pub fn broadcast_presence(&self, bot_id: &str) {
        let Some(bot) = self.get(bot_id) else {
            return;
        };
        let Some(tx) = &self.xmpp_tx else {
            return;
        };
        if bot.state == BotState::Offline {
            return;
        }
        let meta = json!({
            "Status": "Online",
            "AccountId": bot.account_id,
            "DisplayName": bot.display_name,
            "BotMode": bot.mode,
            "PartyId": bot.party_id,
            "LocalOnly": true,
            "Meta": {
                "AthenaCharacter": bot.equipped.outfit,
                "AthenaBackpack": bot.equipped.back_bling,
                "AthenaPickaxe": bot.equipped.pickaxe,
                "AthenaDance": bot.equipped.emote,
                "CosmeticShoes": bot.equipped.kicks,
                "AthenaItemWrap": bot.equipped.wrap,
                "Banner": bot.equipped.banner,
                "Level": bot.settings.level,
                "CrownWins": bot.settings.crowns,
                "Platform": bot.settings.platform,
                "Playlist": bot.settings.playlist,
                "AiBotFill": bot.settings.bot_fill,
            },
            "Timestamp": now_rfc3339(),
        });
        let stanza = format!(
            "<presence from='{jid}/Bot' to='projectr.local'><status>{body}</status></presence>",
            jid = xml_escape(&bot.xmpp_jid),
            body = xml_escape(&meta.to_string()),
        );
        let _ = tx.send(stanza);
    }

    // -----------------------------------------------------------------------
    // Encrypted device-auth vault
    // -----------------------------------------------------------------------

    pub fn vault_link(
        &self,
        label: &str,
        account_id: &str,
        device_id: &str,
        secret: &str,
        owner: Option<&str>,
    ) -> Result<VaultSummary, String> {
        let key = self.vault_key.ok_or_else(|| match &self.vault_key_error {
            Some(err) => format!("Credential vault is locked: {err}"),
            None => format!("Credential vault is locked. {VAULT_KEY_HINT}"),
        })?;
        let label = label.trim();
        if label.is_empty() || label.chars().count() > 32 {
            return Err("Label must be 1 to 32 characters.".to_string());
        }
        if !label.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, ' ' | '_' | '-' | '.')) {
            return Err("Label can use letters, numbers, spaces, '.', '_' and '-' only.".to_string());
        }
        validate_device_auth_format(account_id, device_id, secret)?;
        let vault_id = format!("vault_{}", short_id());
        let aad = aad_for(&vault_id, label, account_id);
        let (device_nonce, device_cipher) = encrypt_field(&key, device_id, &aad)?;
        let (secret_nonce, secret_cipher) = encrypt_field(&key, secret, &aad)?;
        let created_at = now_rfc3339();
        let owner_clean = owner.map(str::trim).filter(|s| !s.is_empty()).map(str::to_string);
        {
            let conn = self.db.lock().unwrap();
            conn.execute(
                "INSERT INTO bot_device_auth_vault (id, label, account_id, device_id_nonce, device_id_cipher, secret_nonce, secret_cipher, owner_user_id, created_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
                params![
                    vault_id,
                    label,
                    account_id,
                    device_nonce,
                    device_cipher,
                    secret_nonce,
                    secret_cipher,
                    owner_clean,
                    created_at
                ],
            )
            .map_err(|e| format!("Failed saving vault entry: {e}"))?;
        }
        self.push_activity(format!(
            "Device auth linked for '{}' as {} (encrypted with AES-256-GCM).",
            label,
            mask_value(account_id)
        ));
        Ok(VaultSummary {
            id: vault_id,
            label: label.to_string(),
            account_id_masked: mask_value(account_id),
            owner_user_id: owner_clean,
            created_at,
            has_device_id: true,
            has_secret: true,
        })
    }

    fn vault_record(&self, vault_id: &str) -> Result<VaultRecord, String> {
        let conn = self.db.lock().unwrap();
        let record = conn
            .query_row(
                "SELECT id, label, account_id, device_id_nonce, device_id_cipher, secret_nonce, secret_cipher FROM bot_device_auth_vault WHERE id = ?1",
                params![vault_id],
                |row| {
                    Ok(VaultRecord {
                        id: row.get(0)?,
                        label: row.get(1)?,
                        account_id: row.get(2)?,
                        device_id_nonce: row.get(3)?,
                        device_id_cipher: row.get(4)?,
                        secret_nonce: row.get(5)?,
                        secret_cipher: row.get(6)?,
                    })
                },
            )
            .optional()
            .map_err(|e| format!("Failed reading vault: {e}"))?;
        record.ok_or_else(|| "Unknown vault id.".to_string())
    }

    fn decrypt_vault_record(&self, record: &VaultRecord) -> Result<DecryptedVault, String> {
        let key = self.vault_key.ok_or_else(|| "Credential vault is locked.".to_string())?;
        let aad = aad_for(&record.id, &record.label, &record.account_id);
        let device_id = decrypt_field(&key, &record.device_id_nonce, &record.device_id_cipher, &aad)?;
        let secret = decrypt_field(&key, &record.secret_nonce, &record.secret_cipher, &aad)?;
        Ok(DecryptedVault { account_id: record.account_id.clone(), device_id, secret })
    }

    pub fn vault_list(&self) -> Vec<VaultSummary> {
        let conn = self.db.lock().unwrap();
        let mut stmt = match conn.prepare(
            "SELECT id, label, account_id, owner_user_id, created_at FROM bot_device_auth_vault ORDER BY created_at ASC",
        ) {
            Ok(s) => s,
            Err(_) => return Vec::new(),
        };
        let rows = stmt.query_map([], |row| {
            let id: String = row.get(0)?;
            let label: String = row.get(1)?;
            let account_id: String = row.get(2)?;
            let owner: Option<String> = row.get(3)?;
            let created_at: String = row.get(4)?;
            Ok(VaultSummary {
                id,
                label,
                account_id_masked: mask_value(&account_id),
                owner_user_id: owner,
                created_at,
                has_device_id: true,
                has_secret: true,
            })
        });
        match rows {
            Ok(iter) => iter.flatten().collect(),
            Err(_) => Vec::new(),
        }
    }

    pub fn vault_delete(&self, vault_id: &str) -> Result<(), String> {
        let deleted = {
            let conn = self.db.lock().unwrap();
            conn.execute("DELETE FROM bot_device_auth_vault WHERE id = ?1", params![vault_id])
                .map_err(|e| format!("Failed deleting vault entry: {e}"))?
        };
        if deleted == 0 {
            return Err("Unknown vault id.".to_string());
        }
        {
            let conn = self.db.lock().unwrap();
            let _ = conn.execute(
                "UPDATE lobby_bots SET vault_id = NULL WHERE vault_id = ?1",
                params![vault_id],
            );
        }
        {
            let mut rt = self.runtime.write().unwrap();
            for bot in rt.bots.values_mut() {
                if bot.vault_id.as_deref() == Some(vault_id) {
                    bot.vault_id = None;
                }
            }
        }
        self.push_activity(format!("Vault entry {vault_id} unlinked and wiped."));
        Ok(())
    }

    // -----------------------------------------------------------------------
    // Presets
    // -----------------------------------------------------------------------

    pub fn preset_save(
        &self,
        name: &str,
        cosmetics: EquippedCosmetics,
        settings: Option<BotSettings>,
    ) -> Result<BotPreset, String> {
        let name = name.trim();
        if name.is_empty() || name.chars().count() > 40 {
            return Err("Preset name must be 1 to 40 characters.".to_string());
        }
        if !name.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, ' ' | '_' | '-' | '.')) {
            return Err("Preset name can use letters, numbers, spaces, '.', '_' and '-' only.".to_string());
        }
        let id = format!("preset_{}", short_id());
        let created_at = now_rfc3339();
        let cosmetics_json = serde_json::to_string(&cosmetics).map_err(|e| e.to_string())?;
        let settings_json = match &settings {
            Some(s) => Some(serde_json::to_string(s).map_err(|e| e.to_string())?),
            None => None,
        };
        {
            let conn = self.db.lock().unwrap();
            conn.execute(
                "INSERT INTO bot_presets (id, name, cosmetics_json, settings_json, created_at) VALUES (?1, ?2, ?3, ?4, ?5)",
                params![id, name, cosmetics_json, settings_json, created_at],
            )
            .map_err(|e| format!("Failed saving preset: {e}"))?;
        }
        self.push_activity(format!("Preset '{name}' saved ({id})."));
        Ok(BotPreset {
            id,
            name: name.to_string(),
            cosmetics,
            settings,
            created_at,
        })
    }

    pub fn preset_lookup(&self, id_or_name: &str) -> Result<BotPreset, String> {
        let needle = id_or_name.trim();
        if needle.is_empty() {
            return Err("Preset id or name is empty.".to_string());
        }
        let conn = self.db.lock().unwrap();
        let mut stmt = conn
            .prepare("SELECT id, name, cosmetics_json, settings_json, created_at FROM bot_presets ORDER BY created_at ASC")
            .map_err(|e| format!("Failed reading presets: {e}"))?;
        let rows = stmt
            .query_map([], |row| {
                let id: String = row.get(0)?;
                let name: String = row.get(1)?;
                let cosmetics_json: String = row.get(2)?;
                let settings_json: Option<String> = row.get(3)?;
                let created_at: String = row.get(4)?;
                Ok((id, name, cosmetics_json, settings_json, created_at))
            })
            .map_err(|e| format!("Failed reading presets: {e}"))?;
        for row in rows.flatten() {
            let (id, name, cosmetics_json, settings_json, created_at) = row;
            if id.eq_ignore_ascii_case(needle) || name.eq_ignore_ascii_case(needle) {
                let cosmetics: EquippedCosmetics = serde_json::from_str(&cosmetics_json).unwrap_or_default();
                let settings: Option<BotSettings> = settings_json.and_then(|s| serde_json::from_str(&s).ok());
                return Ok(BotPreset {
                    id,
                    name,
                    cosmetics,
                    settings,
                    created_at,
                });
            }
        }
        Err(format!("Preset '{needle}' was not found."))
    }

    pub fn presets_list(&self) -> Vec<BotPreset> {
        let conn = self.db.lock().unwrap();
        let mut out = Vec::new();
        if let Ok(mut stmt) = conn.prepare(
            "SELECT id, name, cosmetics_json, settings_json, created_at FROM bot_presets ORDER BY created_at ASC",
        ) {
            if let Ok(rows) = stmt.query_map([], |row| {
                let id: String = row.get(0)?;
                let name: String = row.get(1)?;
                let cosmetics_json: String = row.get(2)?;
                let settings_json: Option<String> = row.get(3)?;
                let created_at: String = row.get(4)?;
                Ok((id, name, cosmetics_json, settings_json, created_at))
            }) {
                for (id, name, cosmetics_json, settings_json, created_at) in rows.flatten() {
                    let cosmetics: EquippedCosmetics =
                        serde_json::from_str(&cosmetics_json).unwrap_or_default();
                    let settings: Option<BotSettings> =
                        settings_json.and_then(|s| serde_json::from_str(&s).ok());
                    out.push(BotPreset {
                        id,
                        name,
                        cosmetics,
                        settings,
                        created_at,
                    });
                }
            }
        }
        out
    }
}

struct DecryptedVault {
    account_id: String,
    #[allow(dead_code)]
    device_id: String,
    #[allow(dead_code)]
    secret: String,
}

pub fn validate_device_auth_format(account_id: &str, device_id: &str, secret: &str) -> Result<(), String> {
    if account_id.trim().is_empty() || account_id.len() > 128 || !account_id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-') {
        return Err("account_id must be letters, numbers, '_' or '-' (max 128 characters).".to_string());
    }
    if device_id.trim().is_empty() || device_id.len() > 256 || !device_id.bytes().all(|b| b.is_ascii_graphic()) {
        return Err("device_id is empty or has invalid characters.".to_string());
    }
    if secret.trim().is_empty() || secret.len() > 256 || !secret.bytes().all(|b| b.is_ascii_graphic()) {
        return Err("secret is empty or has invalid characters.".to_string());
    }
    Ok(())
}

/// Validate a user's own Epic device-auth credentials against the standard OAuth
/// `device_auth` token endpoint. Requires LOBBY_BOT_EPIC_CLIENT_ID and
/// LOBBY_BOT_EPIC_CLIENT_SECRET (an OAuth client that allows the device_auth grant).
/// The returned token is never stored.
pub async fn validate_device_auth_with_epic(account_id: &str, device_id: &str, secret: &str) -> Result<(), String> {
    let client_id = std::env::var("LOBBY_BOT_EPIC_CLIENT_ID").unwrap_or_default().trim().to_string();
    let client_secret = std::env::var("LOBBY_BOT_EPIC_CLIENT_SECRET").unwrap_or_default().trim().to_string();
    if client_id.is_empty() || client_secret.is_empty() {
        return Err(
            "Credential validation is not configured. Set LOBBY_BOT_EPIC_CLIENT_ID and LOBBY_BOT_EPIC_CLIENT_SECRET (an OAuth client allowed to use the device_auth grant) in the backend environment, then link again."
                .to_string(),
        );
    }
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(12))
        .build()
        .map_err(|e| format!("Failed building HTTP client: {e}"))?;
    let resp = client
        .post(EPIC_TOKEN_URL)
        .basic_auth(&client_id, Some(&client_secret))
        .form(&[
            ("grant_type", "device_auth"),
            ("account_id", account_id),
            ("device_id", device_id),
            ("secret", secret),
        ])
        .send()
        .await
        .map_err(|e| format!("Could not reach Epic's OAuth endpoint: {e}"))?;
    if resp.status().is_success() {
        return Ok(());
    }
    let status = resp.status();
    let body: Value = resp.json().await.unwrap_or(Value::Null);
    let code = body
        .get("errorCode")
        .and_then(|v| v.as_str())
        .or_else(|| body.get("error").and_then(|v| v.as_str()))
        .unwrap_or("unknown_error");
    let message = body
        .get("errorMessage")
        .and_then(|v| v.as_str())
        .or_else(|| body.get("message").and_then(|v| v.as_str()))
        .unwrap_or("Epic rejected the device auth credentials.");
    Err(format!("Epic rejected the device auth credentials (HTTP {status}, {code}): {message}"))
}

// ---------------------------------------------------------------------------
// Unit tests
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;

    fn test_manager(xmpp_tx: Option<broadcast::Sender<String>>) -> Arc<LobbyBotManager> {
        LobbyBotManager::open_with_key(
            Path::new(":memory:"),
            None,
            xmpp_tx,
            Some([7u8; 32]),
            None,
        )
        .expect("open in-memory manager")
    }

    #[test]
    fn vault_key_parses_hex_and_base64() {
        let hex_key = "00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff";
        let parsed = parse_vault_key(hex_key).unwrap();
        assert_eq!(parsed[0], 0x00);
        assert_eq!(parsed[31], 0xff);
        let b64 = B64.encode(parsed);
        assert_eq!(parse_vault_key(&b64).unwrap(), parsed);
        assert!(parse_vault_key("too-short").is_err());
    }

    #[test]
    fn aes_gcm_roundtrip_and_nonce_uniqueness() {
        let key = [3u8; 32];
        let aad = "vault_1:main:acct";
        let (n1, c1) = encrypt_field(&key, "device-secret-value", aad).unwrap();
        let (n2, c2) = encrypt_field(&key, "device-secret-value", aad).unwrap();
        assert_ne!(n1, n2, "every encryption must use a fresh nonce");
        assert_ne!(c1, c2, "fresh nonces must produce different ciphertext");
        assert_ne!(c1, b"device-secret-value".to_vec());
        assert_eq!(decrypt_field(&key, &n1, &c1, aad).unwrap(), "device-secret-value");
        assert_eq!(decrypt_field(&key, &n2, &c2, aad).unwrap(), "device-secret-value");
    }

    #[test]
    fn aes_gcm_rejects_wrong_key_wrong_aad_and_tampering() {
        let key = [3u8; 32];
        let other_key = [4u8; 32];
        let aad = "vault_1:main:acct";
        let (nonce, mut cipher) = encrypt_field(&key, "super-secret", aad).unwrap();
        assert!(decrypt_field(&other_key, &nonce, &cipher, aad).is_err());
        assert!(decrypt_field(&key, &nonce, &cipher, "vault_2:main:acct").is_err());
        let last = cipher.len() - 1;
        cipher[last] ^= 0x01;
        assert!(decrypt_field(&key, &nonce, &cipher, aad).is_err());
    }

    #[test]
    fn vault_link_encrypts_and_never_returns_raw_secret_or_device_id() {
        let manager = test_manager(None);
        let device_id = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
        let secret = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
        let summary = manager
            .vault_link("Main Alt", "0123456789abcdef0123456789abcdef", device_id, secret, Some("discord:1"))
            .unwrap();
        assert!(summary.account_id_masked.contains('…'));
        let json_text = serde_json::to_string(&summary).unwrap();
        assert!(!json_text.contains(device_id));
        assert!(!json_text.contains(secret));
        assert!(!json_text.contains("0123456789abcdef0123456789abcdef"));

        // Raw database columns must hold ciphertext, not plaintext.
        let conn = manager.db.lock().unwrap();
        let (device_cipher, secret_cipher, account_plain): (Vec<u8>, Vec<u8>, String) = conn
            .query_row(
                "SELECT device_id_cipher, secret_cipher, account_id FROM bot_device_auth_vault WHERE id = ?1",
                params![summary.id],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .unwrap();
        assert_ne!(device_cipher, device_id.as_bytes());
        assert_ne!(secret_cipher, secret.as_bytes());
        assert_eq!(account_plain, "0123456789abcdef0123456789abcdef");
        drop(conn);

        // The stored fields decrypt back to the original values with the server key.
        let record = manager.vault_record(&summary.id).unwrap();
        let decrypted = manager.decrypt_vault_record(&record).unwrap();
        assert_eq!(decrypted.account_id, "0123456789abcdef0123456789abcdef");
        assert_eq!(decrypted.device_id, device_id);
        assert_eq!(decrypted.secret, secret);

        // Unlink wipes the row.
        manager.vault_delete(&summary.id).unwrap();
        assert!(manager.vault_list().is_empty());
        assert!(manager.vault_record(&summary.id).is_err());
    }

    #[test]
    fn vault_is_locked_without_key() {
        let manager = LobbyBotManager::open_with_key(Path::new(":memory:"), None, None, None, None).unwrap();
        assert!(manager.vault_locked());
        let err = manager
            .vault_link("Alt", "abc123", "device-id", "secret-value", None)
            .unwrap_err();
        assert!(err.contains("locked"));
    }

    #[test]
    fn virtual_bot_spawns_idle_with_local_account() {
        let manager = test_manager(None);
        let bot = manager
            .spawn(BotMode::Virtual, Some("Test Bot"), None, None, Some("user"))
            .unwrap();
        assert!(bot.account_id.starts_with("bot_"));
        assert!(bot.xmpp_jid.ends_with("@projectr.local"));
        assert_eq!(bot.state, BotState::IdleInLobby);
        assert_eq!(bot.mode, BotMode::Virtual);
        assert_eq!(bot.display_name, "Test Bot");
        // No player rows are touched: bots live in their own tables only.
        let snapshot = manager.snapshot_json();
        assert_eq!(snapshot["localOnly"], true);
        assert_eq!(snapshot["liveConnected"], false);
        assert_eq!(snapshot["bots"].as_array().unwrap().len(), 1);
    }

    #[test]
    fn linked_bot_spawn_uses_vault_account_without_exposing_secrets() {
        let manager = test_manager(None);
        let summary = manager
            .vault_link("Alt Account", "acct_0123456789", "device-id-12345678", "secret-value-12345678", None)
            .unwrap();
        let bot = manager
            .spawn(BotMode::Linked, None, Some(&summary.id), None, None)
            .unwrap();
        assert_eq!(bot.mode, BotMode::Linked);
        assert_eq!(bot.account_id, "acct_0123456789");
        assert_eq!(bot.state, BotState::IdleInLobby);
        let text = manager.snapshot_json().to_string();
        assert!(!text.contains("device-id-12345678"));
        assert!(!text.contains("secret-value-12345678"));
    }

    #[test]
    fn auto_accepts_party_invite_and_friends_and_honours_whitelist() {
        let manager = test_manager(None);
        let bot = manager.spawn(BotMode::Virtual, Some("Helper"), None, None, None).unwrap();

        let res = manager.on_party_invite(&bot.id, "player_one", Some("Player One")).unwrap();
        assert_eq!(res["accepted"], true);
        let after = manager.get(&bot.id).unwrap();
        assert_eq!(after.state, BotState::InParty);
        let pid = after.party_id.clone().unwrap();
        let snapshot = manager.snapshot_json();
        let party = &snapshot["parties"][0];
        assert_eq!(party["id"], pid.as_str());
        assert_eq!(party["leader"], "player_one");
        assert_eq!(party["playlist"], "Playlist_DefaultSolo");
        assert_eq!(party["botFill"], 99);

        let res = manager.on_friend_request(&bot.id, "player_one", None).unwrap();
        assert_eq!(res["accepted"], true);
        assert_eq!(manager.snapshot_json()["bots"][0]["friends"][0], "player_one");

        // Whitelist blocks strangers.
        manager.patch_settings(&bot.id, &json!({ "whitelist": ["player_one"] })).unwrap();
        let res = manager.on_party_invite(&bot.id, "stranger", None).unwrap();
        assert_eq!(res["accepted"], false);
        let res = manager.on_friend_request(&bot.id, "stranger", None).unwrap();
        assert_eq!(res["accepted"], false);

        // Auto-accept can be turned off.
        manager.patch_settings(&bot.id, &json!({ "autoAcceptInvites": false, "autoAcceptFriends": false })).unwrap();
        let res = manager.on_party_invite(&bot.id, "player_one", None).unwrap();
        assert_eq!(res["accepted"], false);
    }

    #[test]
    fn skin_chat_command_updates_cosmetics_and_pushes_local_xmpp_presence() {
        let (tx, mut rx) = broadcast::channel::<String>(32);
        let manager = test_manager(Some(tx));
        let bot = manager.spawn(BotMode::Virtual, Some("Chat Bot"), None, None, None).unwrap();
        manager.party_action(&bot.id, "join", Some("player_one"), Some("player_one")).unwrap();
        // Drain spawn/join presence frames.
        while rx.try_recv().is_ok() {}

        let reply = manager
            .handle_chat_line("player_one", "!skin CID_028_Athena_Commando_F")
            .expect("reply");
        assert!(reply.contains("equipped outfit"), "reply: {reply}");
        let after = manager.get(&bot.id).unwrap();
        assert!(after.equipped.outfit.contains("CID_028"));
        let reply = manager.handle_chat_line("player_one", "!emote EID_KPopDance03").unwrap();
        assert!(reply.contains("equipped emote"), "reply: {reply}");
        let reply = manager.handle_chat_line("player_one", "!level 250").unwrap();
        assert!(reply.contains("250"));
        let reply = manager.handle_chat_line("player_one", "!crowns 42").unwrap();
        assert!(reply.contains("42"));
        let reply = manager.handle_chat_line("player_one", "!platform PS5").unwrap();
        assert!(reply.contains("PS5"));

        // Local XMPP bridge must receive a presence frame with the new emote + stats.
        let mut found = false;
        while let Ok(frame) = rx.try_recv() {
            if frame.contains("EID_KPopDance03")
                && frame.contains("Level")
                && frame.contains("250")
                && frame.contains("PS5")
            {
                found = true;
            }
        }
        assert!(found, "expected a local XMPP presence frame with the new emote and stats");

        let reply = manager.handle_chat_line("player_one", "!stopemote").unwrap();
        assert!(reply.contains("cleared the emote"));
        assert!(manager.get(&bot.id).unwrap().equipped.emote.is_empty());
    }

    #[test]
    fn chat_command_skin_by_name_for_correct_slot() {
        let manager = test_manager(None);
        let bot = manager.spawn(BotMode::Virtual, Some("Name Bot"), None, None, None).unwrap();
        // "Floss" is an emote (EID_Floss). !emote Floss must resolve by name.
        let reply = manager.handle_chat_line("local_player", "!emote Floss").unwrap();
        assert!(reply.contains("EID_Floss"), "reply: {reply}");
        // !skin with an outfit name resolves through the built-in catalog.
        let reply = manager.handle_chat_line("local_player", "!skin Renegade Raider").unwrap();
        assert!(reply.contains("Renegade Raider") || reply.contains("CID"), "reply: {reply}");
        let bad = manager.handle_chat_line("local_player", "!platform PC").unwrap();
        assert!(bad.contains("failed"));
        let _ = bot;
    }

    #[test]
    fn auto_leave_on_launch_returns_bot_lobby_bot_to_idle() {
        let manager = test_manager(None);
        let bot = manager.spawn(BotMode::Virtual, Some("Lobby Filler"), None, None, None).unwrap();
        assert_eq!(bot.settings.mode, "bot_lobby");
        assert!(bot.settings.auto_leave_on_launch);
        manager.party_action(&bot.id, "join", Some("player_one"), Some("player_one")).unwrap();
        let res = manager.on_match_launch(&bot.id).unwrap();
        assert!(res["detail"].as_str().unwrap().contains("left party"));
        let after = manager.get(&bot.id).unwrap();
        assert_eq!(after.state, BotState::IdleInLobby);
        assert!(after.party_id.is_none());
        // The human's party stays open; only the bot left it.
        let snapshot = manager.snapshot_json();
        let parties = snapshot["parties"].as_array().unwrap();
        assert_eq!(parties.len(), 1);
        let members = parties[0]["members"].as_array().unwrap();
        assert_eq!(members.len(), 1);
        assert_eq!(members[0], "player_one");
    }

    #[test]
    fn stay_in_match_mode_keeps_bot_in_party_after_launch() {
        let manager = test_manager(None);
        let bot = manager.spawn(BotMode::Virtual, Some("Hub Bot"), None, None, None).unwrap();
        manager.patch_settings(&bot.id, &json!({ "mode": "stay_in_match" })).unwrap();
        manager.party_action(&bot.id, "join", Some("player_one"), Some("player_one")).unwrap();
        manager.on_match_launch(&bot.id).unwrap();
        let after = manager.get(&bot.id).unwrap();
        assert_eq!(after.state, BotState::InMatch);
        assert!(after.party_id.is_some());
    }

    #[test]
    fn party_actions_ready_unready_promote_kick_leave() {
        let manager = test_manager(None);
        let bot = manager.spawn(BotMode::Virtual, Some("Party Bot"), None, None, None).unwrap();
        manager.party_action(&bot.id, "join", Some("leader_one"), Some("leader_one")).unwrap();
        manager.party_action(&bot.id, "ready", None, None).unwrap();
        assert_eq!(manager.get(&bot.id).unwrap().state, BotState::Ready);
        manager.party_action(&bot.id, "unready", None, None).unwrap();
        assert_eq!(manager.get(&bot.id).unwrap().state, BotState::InParty);
        manager.party_action(&bot.id, "promote", None, None).unwrap();
        let snapshot = manager.snapshot_json();
        assert_eq!(snapshot["parties"][0]["leader"], bot.account_id.as_str());
        assert!(manager.party_action(&bot.id, "kick", Some("leader_one"), None).is_ok());
        assert!(manager.party_action(&bot.id, "kick", Some("ghost"), None).is_err());
        manager.party_action(&bot.id, "leave", None, None).unwrap();
        assert_eq!(manager.get(&bot.id).unwrap().state, BotState::IdleInLobby);
        // Actions on a stopped bot are rejected.
        manager.stop(&bot.id).unwrap();
        assert_eq!(manager.get(&bot.id).unwrap().state, BotState::Offline);
        assert!(manager.party_action(&bot.id, "join", None, None).is_err());
    }

    #[test]
    fn settings_validation_and_presets() {
        let manager = test_manager(None);
        let bot = manager.spawn(BotMode::Virtual, Some("Settings Bot"), None, None, None).unwrap();
        assert!(manager.patch_settings(&bot.id, &json!({ "level": 0 })).is_err());
        assert!(manager.patch_settings(&bot.id, &json!({ "level": 1001 })).is_err());
        assert!(manager.patch_settings(&bot.id, &json!({ "crowns": 10000 })).is_err());
        assert!(manager.patch_settings(&bot.id, &json!({ "platform": "PC" })).is_err());
        assert!(manager.patch_settings(&bot.id, &json!({ "playlist": "Playlist_Evil" })).is_err());
        assert!(manager.patch_settings(&bot.id, &json!({ "partyPin": "12" })).is_err());
        let updated = manager
            .patch_settings(
                &bot.id,
                &json!({
                    "level": 500, "crowns": 777, "platform": "SWT",
                    "playlist": "Playlist_Reload_Duo", "botFill": 12,
                    "whitelist": ["friend_one", "friend_two"], "partyPin": "1234",
                    "mode": "afkhub"
                }),
            )
            .unwrap();
        assert_eq!(updated.settings.level, 500);
        assert_eq!(updated.settings.crowns, 777);
        assert_eq!(updated.settings.platform, "SWT");
        assert_eq!(updated.settings.playlist, "Playlist_Reload_Duo");
        assert_eq!(updated.settings.bot_fill, 12);
        assert_eq!(updated.settings.mode, "afkhub");
        assert!(!updated.settings.auto_leave_on_launch);

        let preset = manager
            .preset_save("My Preset", updated.equipped.clone(), Some(updated.settings.clone()))
            .unwrap();
        assert!(manager.presets_list().iter().any(|p| p.id == preset.id));
        assert_eq!(manager.preset_lookup("my preset").unwrap().id, preset.id);

        let reply = manager.handle_chat_line("local_player", "!preset save Chat Preset").unwrap();
        assert!(reply.contains("Saved preset"));
        let reply = manager.handle_chat_line("local_player", "!preset load Chat Preset").unwrap();
        assert!(reply.contains("Loaded preset"));
    }

    #[test]
    fn resolve_cosmetics_accepts_name_bare_id_and_template_id() {
        let manager = test_manager(None);
        assert_eq!(
            manager.resolve_cosmetic_query(CosmeticSlot::Emote, "EID_Floss").unwrap(),
            "AthenaDance:EID_Floss"
        );
        assert_eq!(
            manager.resolve_cosmetic_query(CosmeticSlot::Outfit, "AthenaCharacter:CID_028_Athena_Commando_F").unwrap(),
            "AthenaCharacter:CID_028_Athena_Commando_F"
        );
        let by_name = manager.resolve_cosmetic_query(CosmeticSlot::Pickaxe, "Raider's Revenge").unwrap();
        assert_eq!(by_name, "AthenaPickaxe:Pickaxe_Lockjaw");
        assert!(manager.resolve_cosmetic_query(CosmeticSlot::Outfit, "EID_Floss").is_err());
        assert!(manager.resolve_cosmetic_query(CosmeticSlot::Outfit, "bad id!").is_err());
    }

    #[test]
    fn error_state_uses_exponential_backoff_for_retry() {
        let manager = test_manager(None);
        let bot = manager.spawn(BotMode::Virtual, Some("Retry Bot"), None, None, None).unwrap();
        manager.mark_error(&bot.id, "local session failed");
        let after = manager.get(&bot.id).unwrap();
        assert_eq!(after.state, BotState::Error);
        assert_eq!(after.last_error.as_deref(), Some("local session failed"));
        assert!(after.retry_at > now_ts());
        manager.mark_error(&bot.id, "again");
        let second = manager.get(&bot.id).unwrap();
        assert!(second.retry_at >= after.retry_at);
    }
}
