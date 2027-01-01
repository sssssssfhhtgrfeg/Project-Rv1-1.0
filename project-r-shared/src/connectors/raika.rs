use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{HashMap, HashSet};

/// Request body for `POST /api/project/accounts/:account_id/connectors/raika`.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct RaikaSyncRequest {
    pub source: RaikaSource,
    /// `false` merges and deduplicates; `true` replaces existing cosmetics while
    /// preserving `CosmeticLocker:*` loadouts and currency.
    #[serde(default)]
    pub overwrite: bool,
    /// Target game build, for example `"14.60"`.
    #[serde(default)]
    pub target_build: Option<String>,
    /// Populate `attributes.variants` from the local master cosmetic catalog.
    #[serde(default = "default_grant_variants")]
    pub grant_variants: bool,
    /// Optional Raika image-generation options used when starting a new check.
    #[serde(default)]
    pub images: Option<RaikaImageOptions>,
}

/// Raika Checker API image generation options (`POST /v1/checks` -> `images`).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct RaikaImageOptions {
    #[serde(default = "default_image_categories")]
    pub categories: Vec<String>,
    #[serde(default = "default_image_style")]
    pub style: u32,
    #[serde(default = "default_image_format")]
    pub format: String,
    #[serde(default = "default_image_ratio")]
    pub ratio: String,
}

fn default_image_categories() -> Vec<String> {
    vec!["outfit".to_string(), "all_items".to_string()]
}
fn default_image_style() -> u32 { 11 }
fn default_image_format() -> String { "png".to_string() }
fn default_image_ratio() -> String { "1:1".to_string() }

impl Default for RaikaImageOptions {
    fn default() -> Self {
        Self {
            categories: default_image_categories(),
            style: default_image_style(),
            format: default_image_format(),
            ratio: default_image_ratio(),
        }
    }
}

impl RaikaImageOptions {
    /// Clamp user input to the values accepted by the Raika image options schema.
    pub fn sanitized(&self) -> Self {
        const ALLOWED_CATEGORIES: &[&str] = &[
            "outfit", "mythic", "all_items", "pickaxe", "backpack", "glider", "emote",
            "wrap", "old_skins", "shoes", "emoji", "spray", "bannertoken", "vehicle_body",
        ];
        const ALLOWED_STYLES: &[u32] = &[1, 2, 3, 4, 5, 6, 7, 8, 9, 11, 12, 15];
        let mut categories: Vec<String> = Vec::new();
        for raw in &self.categories {
            let clean = raw.trim().to_ascii_lowercase();
            if ALLOWED_CATEGORIES.contains(&clean.as_str())
                && !categories.contains(&clean)
                && categories.len() < 5
            {
                categories.push(clean);
            }
        }
        if categories.is_empty() {
            categories = default_image_categories();
        }
        let format = match self.format.trim().to_ascii_lowercase().as_str() {
            "jpg" | "jpeg" => "jpeg".to_string(),
            _ => "png".to_string(),
        };
        let ratio = match self.ratio.trim() {
            "4:3" | "3:4" | "16:9" | "9:16" => self.ratio.trim().to_string(),
            _ => "1:1".to_string(),
        };
        let style = if ALLOWED_STYLES.contains(&self.style) { self.style } else { 11 };
        Self { categories, style, format, ratio }
    }
}

fn default_grant_variants() -> bool {
    true
}

impl Default for RaikaSyncRequest {
    fn default() -> Self {
        Self {
            source: RaikaSource::RawJson {
                payload: Value::Null,
            },
            overwrite: false,
            target_build: None,
            grant_variants: true,
            images: None,
        }
    }
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum RaikaSource {
    ApiLookup {
        query: String,
        authorization_code: Option<String>,
    },
    RawJson {
        payload: Value,
    },
}

impl<'de> Deserialize<'de> for RaikaSource {
    fn deserialize<D>(deserializer: D) -> Result<Self, D::Error>
    where
        D: serde::Deserializer<'de>,
    {
        let value = Value::deserialize(deserializer)?;
        let obj = value
            .as_object()
            .ok_or_else(|| serde::de::Error::custom("RaikaSource must be a JSON object"))?;
        if let Some(tag) = obj.get("type").and_then(Value::as_str) {
            let normalized = tag.trim().to_ascii_lowercase();
            match normalized.as_str() {
                "api_lookup" | "apilookup" | "api" | "lookup" => {
                    let query = obj
                        .get("query")
                        .and_then(Value::as_str)
                        .unwrap_or("")
                        .to_string();
                    let authorization_code = obj
                        .get("authorization_code")
                        .or_else(|| obj.get("auth_code"))
                        .and_then(Value::as_str)
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .map(str::to_string);
                    return Ok(Self::ApiLookup {
                        query,
                        authorization_code,
                    });
                }
                "raw_json" | "rawjson" | "json" => {
                    let payload = obj
                        .get("payload")
                        .cloned()
                        .ok_or_else(|| serde::de::Error::missing_field("payload"))?;
                    return Ok(Self::RawJson { payload });
                }
                _ => {
                    return Err(serde::de::Error::custom(format!(
                        "unknown RaikaSource type `{tag}`"
                    )))
                }
            }
        }
        // Accept externally tagged forms such as {"ApiLookup": {...}}.
        if let Some(inner) = obj.get("ApiLookup").or_else(|| obj.get("api_lookup")) {
            let query = inner
                .get("query")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string();
            let authorization_code = inner
                .get("authorization_code")
                .or_else(|| inner.get("auth_code"))
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(str::to_string);
            return Ok(Self::ApiLookup {
                query,
                authorization_code,
            });
        }
        if let Some(inner) = obj.get("RawJson").or_else(|| obj.get("raw_json")) {
            let payload = inner
                .get("payload")
                .cloned()
                .unwrap_or_else(|| inner.clone());
            return Ok(Self::RawJson { payload });
        }
        Err(serde::de::Error::custom(
            "RaikaSource requires type `api_lookup` or `raw_json`",
        ))
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct RaikaSyncResponse {
    pub account_id: String,
    pub source_used: String,
    pub imported_count: usize,
    pub duplicate_count: usize,
    pub skipped_incompatible_count: usize,
    pub profile_revision: i64,
    pub category_breakdown: HashMap<String, usize>,
    #[serde(default)]
    pub images: HashMap<String, String>,
}

/// Backwards-compatible alias for the pre-connector route.
pub type RaikaImportResponse = RaikaSyncResponse;

/// Normalize a raw Epic/Raika cosmetic identifier into a full MCP template ID.
/// Returns `None` for values that are not recognized cosmetic template IDs.
pub fn normalize_template_id(raw: &str) -> Option<String> {
    let trimmed = raw.trim().trim_matches('"').trim();
    if trimmed.is_empty() || trimmed.len() > 160 {
        return None;
    }
    if !trimmed
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '-' | '.' | ':'))
    {
        return None;
    }

    if let Some((prefix, bare)) = trimmed.split_once(':') {
        let bare = bare.trim();
        if bare.is_empty() {
            return None;
        }
        let canonical_prefix = match prefix.to_ascii_lowercase().as_str() {
            "athenacharacter" => "AthenaCharacter",
            "athenabackpack" => "AthenaBackpack",
            "athenapickaxe" => "AthenaPickaxe",
            "athenaglider" => "AthenaGlider",
            "athenadance" => "AthenaDance",
            "athenaskydivecontrail" => "AthenaSkyDiveContrail",
            "athenaitemwrap" => "AthenaItemWrap",
            "athenamusicpack" => "AthenaMusicPack",
            "athenaloadingscreen" => "AthenaLoadingScreen",
            "athenashoe" | "cosmeticshoes" => "AthenaShoe",
            _ => return None,
        };
        return Some(format!("{canonical_prefix}:{bare}"));
    }

    let lower = trimmed.to_ascii_lowercase();
    let prefix = if lower.starts_with("cid_") || lower.starts_with("character_") {
        "AthenaCharacter"
    } else if lower.starts_with("bid_") || lower.starts_with("backpack_") {
        "AthenaBackpack"
    } else if lower.starts_with("pickaxe_") || lower.starts_with("defaultpickaxe") {
        "AthenaPickaxe"
    } else if lower.starts_with("glider_")
        || lower.starts_with("solo_umbrella")
        || lower.starts_with("umbrella_")
    {
        "AthenaGlider"
    } else if lower.starts_with("eid_")
        || lower.starts_with("emoji_")
        || lower.starts_with("spid_")
        || lower.starts_with("spray_")
        || lower.starts_with("toy_")
    {
        "AthenaDance"
    } else if lower.starts_with("trails_") || lower.starts_with("contrail_") {
        "AthenaSkyDiveContrail"
    } else if lower.starts_with("wrap_") {
        "AthenaItemWrap"
    } else if lower.starts_with("musicpack_") {
        "AthenaMusicPack"
    } else if lower.starts_with("lsid_") || lower.starts_with("loadingscreen_") {
        "AthenaLoadingScreen"
    } else if lower.starts_with("shoes_") {
        "AthenaShoe"
    } else {
        return None;
    };

    Some(format!("{prefix}:{trimmed}"))
}

/// Extract cosmetic template IDs recursively from Raika API responses, Raika
/// JSON exports, raw `athena.json` profiles, and flat string arrays.
pub fn extract_cosmetic_ids(payload: &Value) -> Vec<String> {
    let mut seen = HashSet::new();
    let mut ordered = Vec::new();
    collect_ids(payload, &mut seen, &mut ordered);
    ordered
}

fn collect_ids(value: &Value, seen: &mut HashSet<String>, ordered: &mut Vec<String>) {
    match value {
        Value::String(s) => {
            if let Some(tid) = normalize_template_id(s) {
                if seen.insert(tid.clone()) {
                    ordered.push(tid);
                }
            }
        }
        Value::Array(items) => {
            for item in items {
                collect_ids(item, seen, ordered);
            }
        }
        Value::Object(map) => {
            for (key, item) in map {
                if let Some(tid) = normalize_template_id(key) {
                    if seen.insert(tid.clone()) {
                        ordered.push(tid);
                    }
                }
                collect_ids(item, seen, ordered);
            }
        }
        _ => {}
    }
}

/// Canonical category name for a normalized template ID.
pub fn template_category(template_id: &str) -> &'static str {
    let prefix = template_id.split(':').next().unwrap_or("Other");
    match prefix {
        "AthenaCharacter" => "AthenaCharacter",
        "AthenaBackpack" => "AthenaBackpack",
        "AthenaPickaxe" => "AthenaPickaxe",
        "AthenaGlider" => "AthenaGlider",
        "AthenaDance" => "AthenaDance",
        "AthenaSkyDiveContrail" => "AthenaSkyDiveContrail",
        "AthenaItemWrap" => "AthenaItemWrap",
        "AthenaMusicPack" => "AthenaMusicPack",
        "AthenaLoadingScreen" => "AthenaLoadingScreen",
        "AthenaShoe" | "CosmeticShoes" => "AthenaShoe",
        _ => "Other",
    }
}

/// Parse the major version from a build string such as `"14.60"` or `"OT1"`.
/// Returns the fallback (`44`) when the value cannot be parsed.
pub fn parse_build_major(target_build: &str) -> u32 {
    let trimmed = target_build.trim().trim_start_matches(['v', 'V']);
    if trimmed.is_empty() {
        return 44;
    }
    if trimmed.to_ascii_uppercase().starts_with("OT") {
        return 0;
    }
    trimmed
        .split(['.', '-', '_', ' '])
        .next()
        .and_then(|part| part.parse::<u32>().ok())
        .unwrap_or(44)
}

/// Kicks (`AthenaShoe:*` / `CosmeticShoes:*`) require a build with major version >= 28.
pub fn is_template_compatible_with_build(template_id: &str, target_build: Option<&str>) -> bool {
    let Some(build) = target_build.map(str::trim).filter(|s| !s.is_empty()) else {
        return true;
    };
    let category = template_category(template_id);
    if category == "AthenaShoe" {
        return parse_build_major(build) >= 28;
    }
    true
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn normalizes_all_raw_prefixes() {
        let cases = [
            ("CID_028_Athena_Commando_F", "AthenaCharacter:CID_028_Athena_Commando_F"),
            ("Character_Basic", "AthenaCharacter:Character_Basic"),
            ("BID_093_Celestial", "AthenaBackpack:BID_093_Celestial"),
            ("Backpack_Test", "AthenaBackpack:Backpack_Test"),
            ("Pickaxe_Lockjaw", "AthenaPickaxe:Pickaxe_Lockjaw"),
            ("DefaultPickaxe", "AthenaPickaxe:DefaultPickaxe"),
            ("Glider_ID_001", "AthenaGlider:Glider_ID_001"),
            ("Solo_Umbrella", "AthenaGlider:Solo_Umbrella"),
            ("Umbrella_Founders", "AthenaGlider:Umbrella_Founders"),
            ("EID_Floss", "AthenaDance:EID_Floss"),
            ("Emoji_Test", "AthenaDance:Emoji_Test"),
            ("SPID_Test", "AthenaDance:SPID_Test"),
            ("Spray_Test", "AthenaDance:Spray_Test"),
            ("TOY_Test", "AthenaDance:TOY_Test"),
            ("Trails_Test", "AthenaSkyDiveContrail:Trails_Test"),
            ("Contrail_Test", "AthenaSkyDiveContrail:Contrail_Test"),
            ("Wrap_Test", "AthenaItemWrap:Wrap_Test"),
            ("MusicPack_Test", "AthenaMusicPack:MusicPack_Test"),
            ("LSID_Test", "AthenaLoadingScreen:LSID_Test"),
            ("LoadingScreen_Test", "AthenaLoadingScreen:LoadingScreen_Test"),
            ("Shoes_Test", "AthenaShoe:Shoes_Test"),
            (
                "AthenaCharacter:CID_028_Athena_Commando_F",
                "AthenaCharacter:CID_028_Athena_Commando_F",
            ),
            ("CosmeticShoes:Shoes_Test", "AthenaShoe:Shoes_Test"),
        ];
        for (raw, expected) in cases {
            assert_eq!(normalize_template_id(raw).as_deref(), Some(expected), "raw={raw}");
        }
        assert_eq!(normalize_template_id("not-a-cosmetic"), None);
        assert_eq!(normalize_template_id("https://example.com/CID_1.png"), None);
        assert_eq!(normalize_template_id("Quest:Test"), None);
    }

    #[test]
    fn extracts_nested_raika_payload_and_deduplicates() {
        let payload = json!({
            "data": {
                "locker": {
                    "outfits": ["CID_028_Athena_Commando_F"],
                    "backblings": [{"templateId": "BID_093_Celestial"}],
                    "pickaxes": [{"cosmeticId": "Pickaxe_Lockjaw"}],
                    "gliders": [{"backendValue": "Glider_ID_001"}],
                    "emotes": ["EID_Floss"],
                    "wraps": ["Wrap_Test"],
                    "contrails": ["Trails_Test"],
                    "music": ["MusicPack_Test"],
                    "loading_screens": ["LSID_Test"]
                },
                "cosmetics": {"items": {"AthenaCharacter:CID_028_Athena_Commando_F": {}}}
            },
            "profileChanges": [{
                "profile": {
                    "items": {
                        "AthenaDance:EID_RideThePony_Athena": {"templateId": "AthenaDance:EID_RideThePony_Athena"}
                    }
                }
            }],
            "items": ["Shoes_Test", "ignored value", "https://cdn.example/x.png"]
        });
        let ids = extract_cosmetic_ids(&payload);
        assert_eq!(ids.len(), 11, "ids={ids:?}");
        assert!(ids.contains(&"AthenaCharacter:CID_028_Athena_Commando_F".to_string()));
        assert!(ids.contains(&"AthenaBackpack:BID_093_Celestial".to_string()));
        assert!(ids.contains(&"AthenaPickaxe:Pickaxe_Lockjaw".to_string()));
        assert!(ids.contains(&"AthenaGlider:Glider_ID_001".to_string()));
        assert!(ids.contains(&"AthenaDance:EID_Floss".to_string()));
        assert!(ids.contains(&"AthenaDance:EID_RideThePony_Athena".to_string()));
        assert!(ids.contains(&"AthenaItemWrap:Wrap_Test".to_string()));
        assert!(ids.contains(&"AthenaSkyDiveContrail:Trails_Test".to_string()));
        assert!(ids.contains(&"AthenaMusicPack:MusicPack_Test".to_string()));
        assert!(ids.contains(&"AthenaLoadingScreen:LSID_Test".to_string()));
        assert!(ids.contains(&"AthenaShoe:Shoes_Test".to_string()));
    }

    #[test]
    fn request_defaults_and_serde() {
        let req: RaikaSyncRequest = serde_json::from_value(json!({
            "source": {"type": "raw_json", "payload": {"items": ["CID_1"]}}
        }))
        .unwrap();
        assert!(!req.overwrite);
        assert!(req.grant_variants);
        assert!(req.target_build.is_none());

        let api: RaikaSyncRequest = serde_json::from_value(json!({
            "source": {"type": "api_lookup", "query": "some-user"},
            "overwrite": true,
            "target_build": "14.60",
            "grant_variants": false
        }))
        .unwrap();
        assert!(matches!(
            api.source,
            RaikaSource::ApiLookup { ref query, authorization_code: None } if query == "some-user"
        ));
        assert!(api.overwrite);
        assert_eq!(api.target_build.as_deref(), Some("14.60"));
        assert!(!api.grant_variants);
    }

    #[test]
    fn build_filter_skips_kicks_before_major_28() {
        assert!(!is_template_compatible_with_build("AthenaShoe:Shoes_Test", Some("14.60")));
        assert!(!is_template_compatible_with_build("AthenaShoe:Shoes_Test", Some("v27.99")));
        assert!(!is_template_compatible_with_build("AthenaShoe:Shoes_Test", Some("OT1")));
        assert!(is_template_compatible_with_build("AthenaShoe:Shoes_Test", Some("28.00")));
        assert!(is_template_compatible_with_build("AthenaShoe:Shoes_Test", Some("44.10")));
        assert!(is_template_compatible_with_build("AthenaShoe:Shoes_Test", None));
        assert!(is_template_compatible_with_build("AthenaCharacter:CID_1", Some("14.60")));
    }
}
