use crate::http_client::http_request_with_headers;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::env;
use std::fs;
use std::path::Path;
use std::time::Duration;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PortalVaultSnapshot {
    pub display_name: String,
    pub build_version: String,
    pub progression_mode: String,
    pub session_mode: String,
    pub inject_gameserver: bool,
    pub vbucks: i64,
    pub target_device: String,
    pub lan_host_ip: String,
    pub build_folder: String,
    pub pak_source_path: String,
    pub playlist_id: String,
    pub bot_count: u32,
    pub launcher_pending_action: Option<String>,
    pub session_active: bool,
    pub secondary_launcher_pending_action: Option<String>,
    pub secondary_launcher_active: bool,
    pub disable_marks: bool,
    pub classic_emote_wheel: bool,
    pub victory_crowns: u32,
    pub ranked_rank: String,
    pub equipped_character: String,
    pub equipped_backpack: String,
    pub equipped_pickaxe: String,
    pub equipped_glider: String,
    pub equipped_emote: String,
    pub updated_at: String,
    pub last_modified_by: String,
    pub source_label: String,
}

impl Default for PortalVaultSnapshot {
    fn default() -> Self {
        Self {
            display_name: "ProjectR_Dev".to_string(),
            build_version: "44.10".to_string(),
            progression_mode: "unlock_all".to_string(),
            session_mode: "offline_single_player".to_string(),
            inject_gameserver: true,
            vbucks: 13500,
            target_device: "windows_desktop".to_string(),
            lan_host_ip: "192.168.1.50".to_string(),
            build_folder: String::new(),
            pak_source_path: String::new(),
            playlist_id: "Playlist_DefaultSolo".to_string(),
            bot_count: 99,
            launcher_pending_action: None,
            session_active: false,
            secondary_launcher_pending_action: None,
            secondary_launcher_active: false,
            disable_marks: false,
            classic_emote_wheel: false,
            victory_crowns: 99,
            ranked_rank: "Unreal #1".to_string(),
            equipped_character: "AthenaCharacter:CID_017_Athena_Commando_M".to_string(),
            equipped_backpack: "AthenaBackpack:BID_093_Celestial".to_string(),
            equipped_pickaxe: "AthenaPickaxe:Pickaxe_Lockjaw".to_string(),
            equipped_glider: "AthenaGlider:Glider_ID_001".to_string(),
            equipped_emote: "AthenaDance:EID_Floss".to_string(),
            updated_at: String::new(),
            last_modified_by: "Launcher".to_string(),
            source_label: "Not synced yet".to_string(),
        }
    }
}

pub fn default_portal_url() -> String {
    env::var("PROJECTR_PORTAL_URL")
        .ok()
        .map(|s| s.trim().trim_end_matches('/').to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "http://127.0.0.1:3000".to_string())
}

pub fn normalize_portal_url(raw: &str) -> String {
    let trimmed = raw.trim().trim_end_matches('/');
    if trimmed.is_empty() {
        return "http://127.0.0.1:3000".to_string();
    }
    if trimmed.starts_with("http://") || trimmed.starts_with("https://") {
        trimmed.to_string()
    } else {
        format!("http://{trimmed}")
    }
}

fn portal_origin(portal_url: &str) -> String {
    let normalized = normalize_portal_url(portal_url);
    if let Some(scheme_idx) = normalized.find("://") {
        let rest = &normalized[scheme_idx + 3..];
        let host_end = rest.find('/').unwrap_or(rest.len());
        normalized[..scheme_idx + 3 + host_end].to_string()
    } else {
        normalized
    }
}

fn parse_vault_value(v: &Value, source_label: &str) -> PortalVaultSnapshot {
    let mut snap = PortalVaultSnapshot::default();
    snap.source_label = source_label.to_string();

    if let Some(s) = v.get("displayName").and_then(Value::as_str) {
        if !s.trim().is_empty() {
            snap.display_name = s.trim().to_string();
        }
    }
    if let Some(s) = v.get("buildVersion").and_then(Value::as_str) {
        if !s.trim().is_empty() {
            snap.build_version = s.trim().to_string();
        }
    }
    if let Some(s) = v.get("progressionMode").and_then(Value::as_str) {
        snap.progression_mode = if s == "progression" {
            "progression".to_string()
        } else {
            "unlock_all".to_string()
        };
    }
    if let Some(s) = v.get("sessionMode").and_then(Value::as_str) {
        snap.session_mode = if s.to_ascii_lowercase().contains("online") {
            "online_multiplayer".to_string()
        } else {
            "offline_single_player".to_string()
        };
    }
    if let Some(b) = v.get("injectGameserver").and_then(Value::as_bool) {
        snap.inject_gameserver = b;
    }
    if let Some(n) = v.get("vbucks").and_then(Value::as_i64) {
        snap.vbucks = n;
    }
    if let Some(s) = v.get("targetDevice").and_then(Value::as_str) {
        snap.target_device = s.to_string();
    }
    if let Some(s) = v.get("lanHostIp").and_then(Value::as_str) {
        snap.lan_host_ip = s.to_string();
    }
    if let Some(s) = v.get("buildFolder").and_then(Value::as_str) {
        snap.build_folder = s.trim().to_string();
    }
    if let Some(s) = v.get("pakSourcePath").and_then(Value::as_str) {
        snap.pak_source_path = s.trim().to_string();
    }
    if let Some(s) = v.get("playlistId").and_then(Value::as_str) {
        snap.playlist_id = s.to_string();
    }
    if let Some(n) = v.get("botCount").and_then(Value::as_u64) {
        snap.bot_count = (n as u32).min(99);
    }
    snap.launcher_pending_action = v
        .get("launcherPendingAction")
        .and_then(Value::as_str)
        .map(ToString::to_string);
    snap.session_active = v
        .get("sessionActive")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    snap.secondary_launcher_pending_action = v
        .get("secondaryLauncherPendingAction")
        .and_then(Value::as_str)
        .map(ToString::to_string);
    snap.secondary_launcher_active = v
        .get("secondaryLauncherActive")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    snap.disable_marks = v
        .get("disableMarks")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    snap.classic_emote_wheel = v
        .get("classicEmoteWheel")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    if let Some(n) = v.get("victoryCrowns").and_then(Value::as_u64) {
        snap.victory_crowns = (n as u32).min(99999);
    }
    if let Some(s) = v.get("rankedRank").and_then(Value::as_str) {
        if !s.trim().is_empty() {
            snap.ranked_rank = s.trim().to_string();
        }
    }
    if let Some(eq) = v.get("equipped") {
        if let Some(s) = eq.get("character").and_then(Value::as_str) {
            snap.equipped_character = s.to_string();
        }
        if let Some(s) = eq.get("backpack").and_then(Value::as_str) {
            snap.equipped_backpack = s.to_string();
        }
        if let Some(s) = eq.get("pickaxe").and_then(Value::as_str) {
            snap.equipped_pickaxe = s.to_string();
        }
        if let Some(s) = eq.get("glider").and_then(Value::as_str) {
            snap.equipped_glider = s.to_string();
        }
        if let Some(s) = eq.get("emote").and_then(Value::as_str) {
            snap.equipped_emote = s.to_string();
        }
    }
    if let Some(s) = v.get("updatedAt").and_then(Value::as_str) {
        snap.updated_at = s.to_string();
    }
    if let Some(s) = v.get("lastModifiedBy").and_then(Value::as_str) {
        snap.last_modified_by = s.to_string();
    }
    snap
}

fn portal_vault_file_path() -> std::path::PathBuf {
    Path::new("ProjectR_Data").join("portal_vault.json")
}

pub fn read_local_portal_vault_file() -> Result<PortalVaultSnapshot, String> {
    let path = portal_vault_file_path();
    let raw = fs::read_to_string(&path)
        .map_err(|e| format!("Could not read {}: {e}", path.display()))?;
    let val: Value = serde_json::from_str(&raw)
        .map_err(|e| format!("Invalid JSON in {}: {e}", path.display()))?;
    Ok(parse_vault_value(&val, "Local portal_vault.json"))
}

fn write_local_portal_vault_file(snap: &PortalVaultSnapshot) -> Result<(), String> {
    let path = portal_vault_file_path();
    if !path.exists() {
        return Err(format!("{} does not exist locally", path.display()));
    }
    let raw = fs::read_to_string(&path)
        .map_err(|e| format!("Failed reading {}: {e}", path.display()))?;
    let mut val: Value = serde_json::from_str(&raw)
        .map_err(|e| format!("Invalid JSON in {}: {e}", path.display()))?;
    if let Some(obj) = val.as_object_mut() {
        obj.insert("displayName".to_string(), Value::String(snap.display_name.clone()));
        obj.insert("buildVersion".to_string(), Value::String(snap.build_version.clone()));
        obj.insert(
            "progressionMode".to_string(),
            Value::String(snap.progression_mode.clone()),
        );
        obj.insert("vbucks".to_string(), json!(snap.vbucks));
        obj.insert("targetDevice".to_string(), Value::String(snap.target_device.clone()));
        obj.insert("lanHostIp".to_string(), Value::String(snap.lan_host_ip.clone()));
        obj.insert("playlistId".to_string(), Value::String(snap.playlist_id.clone()));
        obj.insert("botCount".to_string(), json!(snap.bot_count));
        obj.insert("disableMarks".to_string(), json!(snap.disable_marks));
        obj.insert(
            "classicEmoteWheel".to_string(),
            json!(snap.classic_emote_wheel),
        );
        obj.insert("victoryCrowns".to_string(), json!(snap.victory_crowns));
        obj.insert("rankedRank".to_string(), Value::String(snap.ranked_rank.clone()));
        obj.insert(
            "lastModifiedBy".to_string(),
            Value::String("Desktop Launcher".to_string()),
        );
    }
    let pretty = serde_json::to_string_pretty(&val)
        .map_err(|e| format!("Failed serializing vault JSON: {e}"))?;
    fs::write(&path, pretty).map_err(|e| format!("Failed writing {}: {e}", path.display()))?;
    Ok(())
}

fn blocking_client(timeout_ms: u64) -> Result<reqwest::blocking::Client, String> {
    reqwest::blocking::Client::builder()
        .timeout(Duration::from_millis(timeout_ms))
        .build()
        .map_err(|e| format!("Failed initializing HTTP client: {e}"))
}

pub fn fetch_portal_snapshot(portal_url: &str) -> Result<PortalVaultSnapshot, String> {
    let base = normalize_portal_url(portal_url);
    let url = format!("{base}/api/vault");
    if let Ok(client) = blocking_client(1500) {
        if let Ok(resp) = client.get(&url).send() {
            if resp.status().is_success() {
                if let Ok(body) = resp.json::<Value>() {
                    if let Some(vault) = body.get("vault") {
                        return Ok(parse_vault_value(vault, "Web Portal API"));
                    }
                }
            }
        }
    }
    read_local_portal_vault_file()
        .map_err(|disk_err| format!("Web Portal unreachable at {url}; fallback failed ({disk_err})"))
}

fn post_portal_json(portal_url: &str, path: &str, payload: &Value) -> Result<Value, String> {
    let base = normalize_portal_url(portal_url);
    let origin = portal_origin(&base);
    let url = format!("{base}{path}");
    let client = blocking_client(2500)?;
    let resp = client
        .post(&url)
        .header("Origin", origin)
        .json(payload)
        .send()
        .map_err(|e| format!("Portal request to {path} failed: {e}"))?;
    let status = resp.status();
    let text = resp.text().unwrap_or_default();
    if !status.is_success() {
        return Err(format!("Portal {path} returned HTTP {status}: {text}"));
    }
    serde_json::from_str(&text)
        .map_err(|e| format!("Invalid JSON from portal {path}: {e}"))
}

pub fn push_portal_config(
    portal_url: &str,
    snap: &PortalVaultSnapshot,
) -> Result<PortalVaultSnapshot, String> {
    let hybrid_payload = json!({
        "displayName": snap.display_name.trim(),
        "disableMarks": snap.disable_marks,
        "classicEmoteWheel": snap.classic_emote_wheel,
        "victoryCrowns": snap.victory_crowns,
        "rankedRank": snap.ranked_rank.trim()
    });

    match post_portal_json(portal_url, "/api/vault/hybrid-config", &hybrid_payload) {
        Ok(mut last_resp) => {
            // Unlock All + STW is the only unlock option.
            if let Ok(r) = post_portal_json(
                portal_url,
                "/api/vault/mode",
                &json!({ "progressionMode": "unlock_all" }),
            ) {
                last_resp = r;
            }
            if let Ok(r) = post_portal_json(
                portal_url,
                "/api/vault/vbucks",
                &json!({ "amount": snap.vbucks }),
            ) {
                last_resp = r;
            }
            if !snap.build_version.trim().is_empty() {
                if let Ok(r) = post_portal_json(
                    portal_url,
                    "/api/vault/season",
                    &json!({ "buildVersion": snap.build_version.trim() }),
                ) {
                    last_resp = r;
                }
            }
            if !snap.target_device.trim().is_empty() && !snap.lan_host_ip.trim().is_empty() {
                if let Ok(r) = post_portal_json(
                    portal_url,
                    "/api/vault/platform",
                    &json!({
                        "targetDevice": snap.target_device.trim(),
                        "lanHostIp": snap.lan_host_ip.trim()
                    }),
                ) {
                    last_resp = r;
                }
            }
            if let Some(vault) = last_resp.get("vault") {
                return Ok(parse_vault_value(vault, "Web Portal API"));
            }
            fetch_portal_snapshot(portal_url)
        }
        Err(http_err) => {
            write_local_portal_vault_file(snap).map_err(|disk_err| {
                format!("{http_err} | Local fallback failed: {disk_err}")
            })?;
            read_local_portal_vault_file()
        }
    }
}

pub fn trigger_portal_preset(
    portal_url: &str,
    preset_id: &str,
) -> Result<PortalVaultSnapshot, String> {
    let resp = post_portal_json(
        portal_url,
        "/api/vault/preset/load",
        &json!({ "presetId": preset_id }),
    )?;
    if let Some(vault) = resp.get("vault") {
        return Ok(parse_vault_value(vault, "Web Portal API"));
    }
    fetch_portal_snapshot(portal_url)
}

pub fn post_portal_hybrid_action(
    portal_url: &str,
    action: &str,
) -> Result<PortalVaultSnapshot, String> {
    let resp = post_portal_json(
        portal_url,
        "/api/vault/launcher-hybrid",
        &json!({ "action": action, "mode": "hybrid" }),
    )?;
    if let Some(vault) = resp.get("vault") {
        return Ok(parse_vault_value(vault, "Web Portal API"));
    }
    fetch_portal_snapshot(portal_url)
}

pub fn sync_snapshot_to_rust_backend(
    http_addr: &str,
    admin_addr: &str,
    admin_secret: &str,
    snap: &PortalVaultSnapshot,
) -> Result<String, String> {
    let headers: Vec<(&str, &str)> = if admin_secret.trim().is_empty() {
        Vec::new()
    } else {
        vec![("X-ProjectR-Admin-Secret", admin_secret.trim())]
    };

    // Keep the shared vault file current so the hook and gameserver can read the
    // four creator toggles even when the web portal is offline.
    let _ = write_local_portal_vault_file(snap);

    let mut applied_steps = 0u32;
    let mut toggles_synced = false;

    let portal_body = json!({
        "displayName": snap.display_name.trim(),
        "disableMarks": snap.disable_marks,
        "classicEmoteWheel": snap.classic_emote_wheel,
        "victoryCrowns": snap.victory_crowns,
        "rankedRank": snap.ranked_rank.trim()
    })
    .to_string();
    if let Ok(r) = http_request_with_headers(
        admin_addr,
        "POST",
        "/api/projectr/portal/sync",
        Some(&portal_body),
        &headers,
        Duration::from_millis(800),
    ) {
        if r.status == 200 {
            applied_steps += 1;
            toggles_synced = true;
        }
    }

    if !snap.build_version.trim().is_empty() {
        let body = json!({ "build_version": snap.build_version.trim() }).to_string();
        if let Ok(r) = http_request_with_headers(
            admin_addr,
            "POST",
            "/api/projectr/admin/season",
            Some(&body),
            &headers,
            Duration::from_millis(800),
        ) {
            if r.status == 200 {
                applied_steps += 1;
            }
        }
    }

    let mode_str = if snap.progression_mode == "progression" {
        "progression"
    } else {
        "unlock_all"
    };
    let mode_body = json!({ "progression_mode": mode_str }).to_string();
    if let Ok(r) = http_request_with_headers(
        admin_addr,
        "POST",
        "/api/projectr/admin/mode",
        Some(&mode_body),
        &headers,
        Duration::from_millis(800),
    ) {
        if r.status == 200 {
            applied_steps += 1;
        }
    }

    let vbucks_body = json!({ "amount": snap.vbucks }).to_string();
    if let Ok(r) = http_request_with_headers(
        admin_addr,
        "POST",
        "/api/projectr/admin/locker/set_vbucks",
        Some(&vbucks_body),
        &headers,
        Duration::from_millis(800),
    ) {
        if r.status == 200 {
            applied_steps += 1;
        }
    }

    let equips = [
        ("Character", snap.equipped_character.as_str()),
        ("Backpack", snap.equipped_backpack.as_str()),
        ("Pickaxe", snap.equipped_pickaxe.as_str()),
        ("Glider", snap.equipped_glider.as_str()),
        ("Dance", snap.equipped_emote.as_str()),
    ];
    for (slot, tid) in equips {
        let clean = tid.trim();
        if clean.is_empty() {
            continue;
        }
        let body = json!({
            "account_id": "ProjectR_OfflineUser",
            "slot": slot,
            "template_id": clean
        })
        .to_string();
        if let Ok(r) = http_request_with_headers(
            http_addr,
            "POST",
            "/api/projectr/locker/equip",
            Some(&body),
            &[],
            Duration::from_millis(800),
        ) {
            if r.status == 200 {
                applied_steps += 1;
            }
        }
    }

    if applied_steps == 0 {
        Err("Local Rust backend is not running on 127.0.0.1:3551/:3553 (settings kept in launcher & portal).".to_string())
    } else {
        Ok(format!(
            "Synced {applied_steps} settings (v{}, {}, {} V-Bucks, {} crowns, '{}' rank, toggles {}) to local Rust backend.",
            snap.build_version,
            mode_str,
            snap.vbucks,
            snap.victory_crowns,
            snap.ranked_rank.trim(),
            if toggles_synced { "synced" } else { "not synced" }
        ))
    }
}
