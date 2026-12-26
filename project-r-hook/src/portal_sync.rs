//! Portal & Hybrid Sync reader for the four creator toggles.
//!
//! Source order (first hit wins):
//! 1. `PROJECTR_PORTAL_SYNC_JSON` environment variable (set by the launcher).
//! 2. `PROJECTR_PORTAL_VAULT` or `ProjectR_Data/portal_vault.json`.
//! 3. Built-in defaults (marks on, modern emote wheel, 99 crowns, "Unreal #1").
//!
//! The state is exposed to the gameserver through `ProjectR_Hook_GetPortalSyncJson`.

use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::env;
use std::fs;
use std::path::PathBuf;
use std::sync::{Mutex, OnceLock};

fn default_crowns() -> u32 {
    99
}

fn default_rank() -> String {
    "Unreal #1".to_string()
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PortalSyncState {
    #[serde(default)]
    pub disable_marks: bool,
    #[serde(default)]
    pub classic_emote_wheel: bool,
    #[serde(default = "default_crowns")]
    pub victory_crowns: u32,
    #[serde(default = "default_rank")]
    pub ranked_rank: String,
}

impl Default for PortalSyncState {
    fn default() -> Self {
        Self {
            disable_marks: false,
            classic_emote_wheel: false,
            victory_crowns: default_crowns(),
            ranked_rank: default_rank(),
        }
    }
}

pub fn sanitize_ranked_rank(raw: &str) -> String {
    let cleaned: String = raw
        .trim()
        .chars()
        .filter(|c| !c.is_control())
        .take(32)
        .collect();
    let cleaned = cleaned.trim().to_string();
    if cleaned.is_empty() {
        default_rank()
    } else {
        cleaned
    }
}

impl PortalSyncState {
    pub fn sanitized(mut self) -> Self {
        self.victory_crowns = self.victory_crowns.min(99_999);
        self.ranked_rank = sanitize_ranked_rank(&self.ranked_rank);
        self
    }

    /// Read the four toggles from any JSON object that holds them as camelCase or
    /// snake_case keys. Missing or mistyped keys keep their default value.
    pub fn from_value(value: &Value) -> Self {
        let mut state = Self::default();
        let get = |camel: &str, snake: &str| value.get(camel).or_else(|| value.get(snake));
        if let Some(v) = get("disableMarks", "disable_marks").and_then(Value::as_bool) {
            state.disable_marks = v;
        }
        if let Some(v) = get("classicEmoteWheel", "classic_emote_wheel").and_then(Value::as_bool) {
            state.classic_emote_wheel = v;
        }
        if let Some(v) = get("victoryCrowns", "victory_crowns").and_then(Value::as_u64) {
            state.victory_crowns = u32::try_from(v).unwrap_or(u32::MAX);
        }
        if let Some(v) = get("rankedRank", "ranked_rank").and_then(Value::as_str) {
            state.ranked_rank = v.to_string();
        }
        state.sanitized()
    }

    pub fn from_json_str(raw: &str) -> Option<Self> {
        let value: Value = serde_json::from_str(raw).ok()?;
        if !value.is_object() {
            return None;
        }
        Some(Self::from_value(&value))
    }
}

pub fn vault_file_path() -> PathBuf {
    env::var("PROJECTR_PORTAL_VAULT")
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("ProjectR_Data").join("portal_vault.json"))
}

/// Resolve the current toggles together with the name of the source that supplied them.
pub fn load_state() -> (PortalSyncState, &'static str) {
    if let Ok(raw) = env::var("PROJECTR_PORTAL_SYNC_JSON") {
        if let Some(state) = PortalSyncState::from_json_str(&raw) {
            return (state, "env");
        }
    }
    if let Ok(raw) = fs::read_to_string(vault_file_path()) {
        if let Some(state) = PortalSyncState::from_json_str(&raw) {
            return (state, "vaultFile");
        }
    }
    (PortalSyncState::default(), "defaults")
}

static STATE: OnceLock<Mutex<(PortalSyncState, &'static str)>> = OnceLock::new();

fn state_lock() -> &'static Mutex<(PortalSyncState, &'static str)> {
    STATE.get_or_init(|| Mutex::new(load_state()))
}

/// Re-read the toggles from the environment or the vault file and cache them.
pub fn refresh() -> PortalSyncState {
    let (state, source) = load_state();
    if let Ok(mut guard) = state_lock().lock() {
        *guard = (state.clone(), source);
    }
    state
}

pub fn snapshot() -> (PortalSyncState, &'static str) {
    if let Ok(guard) = state_lock().lock() {
        (guard.0.clone(), guard.1)
    } else {
        (PortalSyncState::default(), "defaults")
    }
}

/// JSON handed to the gameserver: the four camelCase toggles plus `source`.
pub fn snapshot_json() -> String {
    let (state, source) = snapshot();
    serde_json::json!({
        "disableMarks": state.disable_marks,
        "classicEmoteWheel": state.classic_emote_wheel,
        "victoryCrowns": state.victory_crowns,
        "rankedRank": state.ranked_rank,
        "source": source,
    })
    .to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn defaults_match_portal_defaults() {
        let d = PortalSyncState::default();
        assert!(!d.disable_marks);
        assert!(!d.classic_emote_wheel);
        assert_eq!(d.victory_crowns, 99);
        assert_eq!(d.ranked_rank, "Unreal #1");
    }

    #[test]
    fn parses_camel_case_vault_json() {
        let raw = r#"{
            "displayName": "ProjectR_Dev",
            "disableMarks": true,
            "classicEmoteWheel": true,
            "victoryCrowns": 12,
            "rankedRank": "Diamond II",
            "buildVersion": "44.10"
        }"#;
        let state = PortalSyncState::from_json_str(raw).expect("valid vault json");
        assert!(state.disable_marks);
        assert!(state.classic_emote_wheel);
        assert_eq!(state.victory_crowns, 12);
        assert_eq!(state.ranked_rank, "Diamond II");
    }

    #[test]
    fn parses_snake_case_and_clamps_values() {
        let raw = r#"{"disable_marks": true, "victory_crowns": 5000000, "ranked_rank": "  Unreal \u0007#1  "}"#;
        let state = PortalSyncState::from_json_str(raw).expect("valid json");
        assert!(state.disable_marks);
        assert!(!state.classic_emote_wheel);
        assert_eq!(state.victory_crowns, 99_999);
        assert_eq!(state.ranked_rank, "Unreal #1");
    }

    #[test]
    fn blank_rank_and_bad_json_fall_back() {
        let state = PortalSyncState::from_value(&serde_json::json!({ "rankedRank": "   " }));
        assert_eq!(state.ranked_rank, "Unreal #1");
        assert!(PortalSyncState::from_json_str("not json").is_none());
        assert!(PortalSyncState::from_json_str("[1,2,3]").is_none());
    }

    #[test]
    fn json_output_has_the_four_camel_case_keys() {
        let state = PortalSyncState {
            disable_marks: true,
            classic_emote_wheel: true,
            victory_crowns: 5,
            ranked_rank: "Elite".to_string(),
        };
        let raw = serde_json::json!({
            "disableMarks": state.disable_marks,
            "classicEmoteWheel": state.classic_emote_wheel,
            "victoryCrowns": state.victory_crowns,
            "rankedRank": state.ranked_rank,
        })
        .to_string();
        let parsed = PortalSyncState::from_json_str(&raw).unwrap();
        assert_eq!(parsed, state);
    }
}
