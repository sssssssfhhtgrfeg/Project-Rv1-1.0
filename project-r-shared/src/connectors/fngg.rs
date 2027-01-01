//! Fortnite.GG Locker Connector DTOs and pure normalization helpers.
//!
//! This module is fully independent from the Raika connector and from the
//! Project R locker PNG renderer.

use serde::{Deserialize, Serialize};
use serde_json::Value;

pub const FORTNITE_GG_LOCKER_URL_PREFIX: &str = "https://fortnite.gg/my-locker?items=";

fn default_grant_variants() -> bool {
    true
}

/// Request body for `POST /api/project/accounts/:account_id/connectors/fngg/import`.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct FnggImportRequest {
    pub source: FnggImportSource,
    #[serde(default)]
    pub overwrite: bool,
    #[serde(default)]
    pub target_build: Option<String>,
    #[serde(default = "default_grant_variants")]
    pub grant_variants: bool,
}

impl Default for FnggImportRequest {
    fn default() -> Self {
        Self {
            source: FnggImportSource::CosmeticIds { ids: Vec::new() },
            overwrite: false,
            target_build: None,
            grant_variants: true,
        }
    }
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum FnggImportSource {
    LockerUrl {
        url: String,
    },
    FnggJson {
        payload: Value,
    },
    CosmeticIds {
        ids: Vec<String>,
    },
}

impl<'de> Deserialize<'de> for FnggImportSource {
    fn deserialize<D>(deserializer: D) -> Result<Self, D::Error>
    where
        D: serde::Deserializer<'de>,
    {
        let value = Value::deserialize(deserializer)?;
        let obj = value
            .as_object()
            .ok_or_else(|| serde::de::Error::custom("FnggImportSource must be a JSON object"))?;
        if let Some(tag) = obj.get("type").and_then(Value::as_str) {
            let normalized = tag.trim().to_ascii_lowercase();
            match normalized.as_str() {
                "locker_url" | "lockerurl" | "url" => {
                    let url = obj
                        .get("url")
                        .and_then(Value::as_str)
                        .unwrap_or("")
                        .to_string();
                    return Ok(Self::LockerUrl { url });
                }
                "fngg_json" | "fnggjson" | "json" | "raw_json" => {
                    let payload = obj
                        .get("payload")
                        .cloned()
                        .ok_or_else(|| serde::de::Error::missing_field("payload"))?;
                    return Ok(Self::FnggJson { payload });
                }
                "cosmetic_ids" | "cosmeticids" | "ids" => {
                    let ids = obj
                        .get("ids")
                        .cloned()
                        .unwrap_or_else(|| Value::Array(Vec::new()));
                    let ids = parse_id_array(&ids).map_err(serde::de::Error::custom)?;
                    return Ok(Self::CosmeticIds { ids });
                }
                _ => {
                    return Err(serde::de::Error::custom(format!(
                        "unknown FnggImportSource type `{tag}`"
                    )))
                }
            }
        }
        // Accept externally tagged forms such as {"LockerUrl": {...}}.
        if let Some(inner) = obj
            .get("LockerUrl")
            .or_else(|| obj.get("locker_url"))
        {
            let url = inner
                .get("url")
                .and_then(Value::as_str)
                .or_else(|| inner.as_str())
                .unwrap_or("")
                .to_string();
            return Ok(Self::LockerUrl { url });
        }
        if let Some(inner) = obj.get("FnggJson").or_else(|| obj.get("fngg_json")) {
            let payload = inner
                .get("payload")
                .cloned()
                .unwrap_or_else(|| inner.clone());
            return Ok(Self::FnggJson { payload });
        }
        if let Some(inner) = obj
            .get("CosmeticIds")
            .or_else(|| obj.get("cosmetic_ids"))
        {
            let raw_ids = inner.get("ids").cloned().unwrap_or_else(|| inner.clone());
            let ids = parse_id_array(&raw_ids).map_err(serde::de::Error::custom)?;
            return Ok(Self::CosmeticIds { ids });
        }
        Err(serde::de::Error::custom(
            "FnggImportSource requires type `locker_url`, `fngg_json`, or `cosmetic_ids`",
        ))
    }
}

fn parse_id_array(value: &Value) -> Result<Vec<String>, String> {
    if let Some(arr) = value.as_array() {
        return Ok(arr
            .iter()
            .filter_map(|entry| {
                entry
                    .as_str()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(str::to_string)
                    .or_else(|| entry.as_u64().map(|n| n.to_string()))
            })
            .collect());
    }
    if let Some(text) = value.as_str() {
        return Ok(text
            .split(|c: char| c == ',' || c.is_whitespace())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string)
            .collect());
    }
    Err("ids must be an array of cosmetic IDs".to_string())
}

/// Response body for `GET /api/project/accounts/:account_id/connectors/fngg/export`.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct FnggExportResponse {
    pub account_id: String,
    pub fngg_ids: Vec<String>,
    pub cosmetic_count: usize,
    pub shareable_json: Value,
}

/// Extract the `items` query parameter from a Fortnite.GG locker URL.
/// Accepts full URLs, scheme-less URLs, and raw payload strings.
pub fn extract_fngg_locker_payload(url_or_payload: &str) -> Option<String> {
    let trimmed = url_or_payload.trim();
    if trimmed.is_empty() {
        return None;
    }
    let lower = trimmed.to_ascii_lowercase();
    if !lower.contains("fortnite.gg") && !lower.contains('?') && !trimmed.contains('=') {
        // Raw encoded payloads only use URL-safe base64 characters.
        if trimmed
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == ',')
        {
            return Some(trimmed.to_string());
        }
    }
    let query = trimmed.split_once('?').map(|(_, q)| q).unwrap_or(trimmed);
    for pair in query.split('&') {
        let (key, value) = pair.split_once('=').unwrap_or(("items", pair));
        if key.eq_ignore_ascii_case("items") || key.eq_ignore_ascii_case("locker") {
            let decoded = url_decode(value.trim());
            if !decoded.is_empty() {
                return Some(decoded);
            }
        }
    }
    None
}

fn url_decode(raw: &str) -> String {
    let bytes = raw.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        match bytes[i] {
            b'%' if i + 2 < bytes.len() => {
                let hi = (bytes[i + 1] as char).to_digit(16);
                let lo = (bytes[i + 2] as char).to_digit(16);
                if let (Some(hi), Some(lo)) = (hi, lo) {
                    out.push(((hi << 4) | lo) as u8);
                    i += 3;
                    continue;
                }
                out.push(bytes[i]);
                i += 1;
            }
            b'+' => {
                out.push(b' ');
                i += 1;
            }
            b => {
                out.push(b);
                i += 1;
            }
        }
    }
    String::from_utf8_lossy(&out).to_string()
}

/// Map a bare Fortnite cosmetic key or MCP template ID to its MCP prefix.
/// Unknown keys return `None`.
pub fn fngg_template_prefix_for_bare_id(raw: &str) -> Option<&'static str> {
    let trimmed = raw.trim();
    if let Some((prefix, _)) = trimmed.split_once(':') {
        let lower = prefix.to_ascii_lowercase();
        return match lower.as_str() {
            "athenacharacter" => Some("AthenaCharacter"),
            "athenabackpack" => Some("AthenaBackpack"),
            "athenapickaxe" => Some("AthenaPickaxe"),
            "athenaglider" => Some("AthenaGlider"),
            "athenadance" => Some("AthenaDance"),
            "athenaitemwrap" => Some("AthenaItemWrap"),
            "athenaskydivecontrail" => Some("AthenaSkyDiveContrail"),
            "athenamusicpack" => Some("AthenaMusicPack"),
            "athenaloadingscreen" => Some("AthenaLoadingScreen"),
            "athenashoe" | "cosmeticshoes" => Some("AthenaShoe"),
            _ => None,
        };
    }
    let lower = trimmed.to_ascii_lowercase();
    if lower.starts_with("cid_") || lower.starts_with("character_") {
        Some("AthenaCharacter")
    } else if lower.starts_with("bid_") || lower.starts_with("backpack_") {
        Some("AthenaBackpack")
    } else if lower.starts_with("pickaxe_") || lower.starts_with("defaultpickaxe") {
        Some("AthenaPickaxe")
    } else if lower.starts_with("glider_")
        || lower.starts_with("umbrella_")
        || lower.starts_with("solo_umbrella")
    {
        Some("AthenaGlider")
    } else if lower.starts_with("eid_")
        || lower.starts_with("emoji_")
        || lower.starts_with("spid_")
        || lower.starts_with("spray_")
        || lower.starts_with("toy_")
    {
        Some("AthenaDance")
    } else if lower.starts_with("trails_") || lower.starts_with("contrail_") {
        Some("AthenaSkyDiveContrail")
    } else if lower.starts_with("wrap_") {
        Some("AthenaItemWrap")
    } else if lower.starts_with("musicpack_") {
        Some("AthenaMusicPack")
    } else if lower.starts_with("lsid_") || lower.starts_with("loadingscreen_") {
        Some("AthenaLoadingScreen")
    } else if lower.starts_with("shoes_") || lower.starts_with("shoe_") {
        Some("AthenaShoe")
    } else {
        None
    }
}

/// Normalize a Fortnite.GG cosmetic ID (bare key, MCP template ID, or numeric
/// string resolved through a mapping) into a full MCP template ID.
pub fn normalize_fngg_template_id(raw: &str) -> Option<String> {
    let trimmed = raw.trim().trim_matches('"').trim();
    if trimmed.is_empty() || trimmed.len() > 160 {
        return None;
    }
    if let Some((_, bare)) = trimmed.split_once(':') {
        let prefix = fngg_template_prefix_for_bare_id(trimmed)?;
        let bare = bare.trim();
        if bare.is_empty() {
            return None;
        }
        return Some(format!("{prefix}:{bare}"));
    }
    let prefix = fngg_template_prefix_for_bare_id(trimmed)?;
    Some(format!("{prefix}:{trimmed}"))
}

/// Build the public shareable JSON payload attached to an export response.
pub fn build_fngg_shareable_json(
    account_id: &str,
    display_name: &str,
    locker_url: &str,
    fngg_ids: &[String],
    items: &[Value],
) -> Value {
    serde_json::json!({
        "source": "project-r",
        "format": "fortnite.gg-locker-export",
        "account_id": account_id,
        "display_name": display_name,
        "url": locker_url,
        "fngg_ids": fngg_ids,
        "items": items,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn parses_all_source_shapes_and_tolerates_aliases() {
        let req: FnggImportRequest = serde_json::from_value(json!({
            "source": {"type": "locker_url", "url": "https://fortnite.gg/my-locker?items=abc"},
            "overwrite": true,
            "target_build": "14.60",
            "grant_variants": false
        }))
        .unwrap();
        assert!(matches!(req.source, FnggImportSource::LockerUrl { .. }));
        assert!(req.overwrite);
        assert!(!req.grant_variants);

        let req_json: FnggImportRequest = serde_json::from_value(json!({
            "source": {"type": "fngg_json", "payload": {"items": [1, 2]}}
        }))
        .unwrap();
        assert!(matches!(req_json.source, FnggImportSource::FnggJson { .. }));
        assert!(req_json.grant_variants);

        let req_ids: FnggImportRequest = serde_json::from_value(json!({
            "source": {"type": "cosmetic_ids", "ids": ["CID_028_Athena_Commando_F", 261]}
        }))
        .unwrap();
        match req_ids.source {
            FnggImportSource::CosmeticIds { ids } => {
                assert_eq!(ids, vec!["CID_028_Athena_Commando_F", "261"]);
            }
            _ => panic!("expected CosmeticIds"),
        }
    }

    #[test]
    fn extracts_payload_from_urls_and_normalizes_ids() {
        assert_eq!(
            extract_fngg_locker_payload("https://fortnite.gg/my-locker?items=abc_DEF-123").as_deref(),
            Some("abc_DEF-123")
        );
        assert_eq!(
            extract_fngg_locker_payload("my-locker?foo=1&items=abc%2D123").as_deref(),
            Some("abc-123")
        );
        assert_eq!(
            normalize_fngg_template_id("CID_028_Athena_Commando_F").as_deref(),
            Some("AthenaCharacter:CID_028_Athena_Commando_F")
        );
        assert_eq!(
            normalize_fngg_template_id("eid_takethel").as_deref(),
            Some("AthenaDance:eid_takethel")
        );
        assert_eq!(normalize_fngg_template_id("wrap_042_gold").as_deref(), Some("AthenaItemWrap:wrap_042_gold"));
        assert_eq!(normalize_fngg_template_id("shoes_atlasbrightattire").as_deref(), Some("AthenaShoe:shoes_atlasbrightattire"));
        assert!(normalize_fngg_template_id("not-a-cosmetic").is_none());
    }

    #[test]
    fn builds_shareable_json_round_trip_fields() {
        let json_value = build_fngg_shareable_json(
            "AcctA",
            "Player",
            FORTNITE_GG_LOCKER_URL_PREFIX,
            &["261".to_string()],
            &[json!({"template_id": "AthenaCharacter:CID_694_Athena_Commando_M_CatBurglar"})],
        );
        assert_eq!(json_value["source"], "project-r");
        assert_eq!(json_value["account_id"], "AcctA");
        assert_eq!(json_value["fngg_ids"][0], "261");
    }
}
