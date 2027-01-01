//! 1:1 live-style Item Shop storefront engine and snapshot importer.
//!
//! `POST /admin/shop/import-snapshot` accepts a standard `catalog.json`
//! snapshot (live `storefronts[].catalogEntries[]` shape, or a compact
//! `sections[]` / `offers[]` shape). When no snapshot exists for the current
//! UTC day, the shop auto-rotates from the local parsed cosmetic catalog
//! (`cache/cosmetics/metadata_index.json`) using released items only.

use chrono::{DateTime, Duration, Utc};
use project_r_shared::{AccountVault, McpItem, ProgressionMode, PurchaseHistoryEntry};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use uuid::Uuid;

pub const SHOP_SNAPSHOT_META_KEY: &str = "shop_snapshot_json";
pub const LOCAL_COSMETIC_INDEX_PATH: &str = "./cache/cosmetics/metadata_index.json";

/// Canonical v44.10+ storefront sections in display order.
pub const SECTION_ORDER: &[&str] = &[
    "V-Bucks",
    "Crew",
    "Packs",
    "Featured",
    "Daily",
    "JamTracks",
    "LEGO",
    "Vehicles",
    "Kicks",
    "Sidekicks",
    "CrossoverBundles",
    "SpecialOffers",
];

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct SnapshotOffer {
    pub offer_id: String,
    #[serde(default)]
    pub dev_name: String,
    pub title: String,
    #[serde(default)]
    pub description: String,
    pub section: String,
    #[serde(default)]
    pub template_ids: Vec<String>,
    pub regular_price: i64,
    pub final_price: i64,
    #[serde(default)]
    pub bundle: bool,
    #[serde(default)]
    pub tile_size: String,
    #[serde(default)]
    pub categories: Vec<String>,
    #[serde(default = "default_true")]
    pub giftable: bool,
    #[serde(default)]
    pub meta_info: Vec<Value>,
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StoredShopSnapshot {
    pub day: String,
    pub source: String,
    pub generated_at: DateTime<Utc>,
    pub offers: Vec<SnapshotOffer>,
}

fn meta_value<'a>(meta: &'a [Value], key: &str) -> Option<&'a Value> {
    meta.iter().find_map(|entry| {
        if entry.get("key").and_then(Value::as_str) == Some(key) {
            entry.get("value")
        } else {
            None
        }
    })
}

fn meta_i64(meta: &[Value], key: &str) -> i64 {
    match meta_value(meta, key) {
        Some(Value::Number(n)) => n.as_i64().or_else(|| n.as_f64().map(|f| f.round() as i64)).unwrap_or(0),
        Some(Value::String(s)) => s.trim().parse::<i64>().unwrap_or(0),
        _ => 0,
    }
}

fn meta_bool(meta: &[Value], key: &str) -> bool {
    match meta_value(meta, key) {
        Some(Value::Bool(b)) => *b,
        Some(Value::Number(n)) => n.as_i64().unwrap_or(0) != 0,
        Some(Value::String(s)) => matches!(s.trim().to_ascii_lowercase().as_str(), "1" | "true" | "yes"),
        _ => false,
    }
}

/// Built-in free packs always shown in the storefront (V-Bucks, Crew, money packs).
/// The original live price is kept in `regular_price` / `OriginalPrice` meta, while
/// `final_price` is 0 so the client charges nothing.
pub fn free_store_offers() -> Vec<SnapshotOffer> {
    fn pack(
        offer_id: &str,
        title: &str,
        description: &str,
        section: &str,
        regular_price: i64,
        template_ids: &[&str],
        kind: &str,
        vbucks: i64,
        pass_levels: i64,
        grant_pass_premium: bool,
    ) -> SnapshotOffer {
        let original_label = format!("${:.2}", regular_price as f64 / 100.0);
        SnapshotOffer {
            offer_id: offer_id.to_string(),
            dev_name: format!("ProjectR_Free_{}", offer_id.trim_start_matches("free_")),
            title: title.to_string(),
            description: description.to_string(),
            section: section.to_string(),
            template_ids: template_ids.iter().map(|s| (*s).to_string()).collect(),
            regular_price,
            final_price: 0,
            bundle: !template_ids.is_empty(),
            tile_size: if template_ids.is_empty() { "Normal".to_string() } else { "DoubleWide".to_string() },
            categories: vec![section.to_string()],
            giftable: false,
            meta_info: vec![
                json!({ "key": "OfferKind", "value": kind }),
                json!({ "key": "OriginalPrice", "value": original_label }),
                json!({ "key": "VbucksAmount", "value": vbucks }),
                json!({ "key": "PassLevels", "value": pass_levels }),
                json!({ "key": "GrantPassPremium", "value": grant_pass_premium }),
            ],
        }
    }
    vec![
        pack(
            "free_vbucks_1000",
            "1,000 V-Bucks",
            "1,000 V-Bucks added to your wallet. Original price $9.99 — free here.",
            "V-Bucks",
            999,
            &[],
            "vbucks_pack",
            1_000,
            0,
            false,
        ),
        pack(
            "free_vbucks_2800",
            "2,800 V-Bucks",
            "2,800 V-Bucks added to your wallet. Original price $24.99 — free here.",
            "V-Bucks",
            2_499,
            &[],
            "vbucks_pack",
            2_800,
            0,
            false,
        ),
        pack(
            "free_vbucks_5000",
            "5,000 V-Bucks",
            "5,000 V-Bucks added to your wallet. Original price $39.99 — free here.",
            "V-Bucks",
            3_999,
            &[],
            "vbucks_pack",
            5_000,
            0,
            false,
        ),
        pack(
            "free_vbucks_13500",
            "13,500 V-Bucks",
            "13,500 V-Bucks added to your wallet. Original price $99.99 — free here.",
            "V-Bucks",
            9_999,
            &[],
            "vbucks_pack",
            13_500,
            0,
            false,
        ),
        pack(
            "free_starter_pack",
            "Starter Pack",
            "600 V-Bucks + Black Knight outfit. Original price $4.99 — free here.",
            "Packs",
            499,
            &["AthenaCharacter:CID_035_Athena_Commando_M_Medieval"],
            "money_pack",
            600,
            0,
            false,
        ),
        pack(
            "free_level_up_pack",
            "Level Up Pack",
            "25 Battle Pass levels added to every pass. Original price $9.99 — free here.",
            "Packs",
            999,
            &[],
            "money_pack",
            0,
            25,
            false,
        ),
        pack(
            "free_quest_pack",
            "Quest Pack",
            "2,800 V-Bucks + Celestial Back Bling + Neon Party Wrap. Original price $19.99 — free here.",
            "Packs",
            1_999,
            &[
                "AthenaBackpack:BID_093_Celestial",
                "AthenaItemWrap:Wrap_253_NeonParty",
            ],
            "money_pack",
            2_800,
            0,
            false,
        ),
        pack(
            "free_crew_pack",
            "Fortnite Crew",
            "1,000 V-Bucks + Crew Pack (Gwenpool outfit, Celestial Back Bling, Raider's Revenge) + every Battle Pass premium. Original price $11.99/month — free here.",
            "Crew",
            1_199,
            &[
                "AthenaCharacter:CID_C5S4_Gwenpool_Backport",
                "AthenaBackpack:BID_093_Celestial",
                "AthenaPickaxe:Pickaxe_ID_013_Teslacoil",
            ],
            "crew",
            1_000,
            0,
            true,
        ),
    ]
}

pub fn is_free_pack_offer(offer: &SnapshotOffer) -> bool {
    meta_value(&offer.meta_info, "OfferKind")
        .and_then(Value::as_str)
        .is_some_and(|kind| matches!(kind, "vbucks_pack" | "money_pack" | "crew"))
}

/// Append the built-in free packs to any offer list without duplicating them.
pub fn with_free_store_offers(mut offers: Vec<SnapshotOffer>) -> Vec<SnapshotOffer> {
    let free = free_store_offers();
    let free_ids: Vec<String> = free.iter().map(|o| o.offer_id.clone()).collect();
    offers.retain(|o| !free_ids.iter().any(|id| id == &o.offer_id));
    offers.extend(free);
    offers
}

fn fnv1a(input: &str) -> u64 {
    let mut hash: u64 = 0xcbf29ce484222325;
    for byte in input.as_bytes() {
        hash ^= u64::from(*byte);
        hash = hash.wrapping_mul(0x100000001b3);
    }
    hash
}

fn normalize_token(raw: &str) -> String {
    raw.chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .collect::<String>()
        .to_ascii_lowercase()
}

/// Map a raw section/storefront name to a canonical section.
pub fn normalize_section_name(raw: &str) -> Option<&'static str> {
    let token = normalize_token(raw);
    if token.is_empty() {
        return None;
    }
    if token.contains("vbucks") {
        Some("V-Bucks")
    } else if token.contains("crew") {
        Some("Crew")
    } else if token.contains("pack") {
        Some("Packs")
    } else if token.contains("featured") {
        Some("Featured")
    } else if token.contains("daily") {
        Some("Daily")
    } else if token.contains("jam") {
        Some("JamTracks")
    } else if token.contains("lego") {
        Some("LEGO")
    } else if token.contains("vehicle") || token.contains("rocket") {
        Some("Vehicles")
    } else if token.contains("kick") || token.contains("shoe") {
        Some("Kicks")
    } else if token.contains("sidekick") || token.contains("companion") {
        Some("Sidekicks")
    } else if token.contains("crossover") || token.contains("bundle") {
        Some("CrossoverBundles")
    } else if token.contains("special") || token.contains("offer") || token.contains("deal") {
        Some("SpecialOffers")
    } else {
        None
    }
}

fn infer_section_for_template(template_id: &str, bundle: bool) -> &'static str {
    let lower = template_id.to_ascii_lowercase();
    if lower.starts_with("sparkssong:") || lower.starts_with("sparks") {
        "JamTracks"
    } else if lower.starts_with("juno") || lower.starts_with("bean") {
        "LEGO"
    } else if lower.starts_with("vehiclecosmetics") || lower.starts_with("carskin") {
        "Vehicles"
    } else if lower.starts_with("cosmeticshoes:") || lower.starts_with("athenashoes:") {
        "Kicks"
    } else if lower.starts_with("cosmeticcompanion:") || lower.starts_with("athenapetcarrier:") {
        "Sidekicks"
    } else if bundle {
        "CrossoverBundles"
    } else {
        "Daily"
    }
}

fn parse_i64(value: Option<&Value>) -> Option<i64> {
    match value? {
        Value::Number(n) => n.as_i64().or_else(|| n.as_f64().map(|f| f.round() as i64)),
        Value::String(s) => s.trim().parse::<i64>().ok(),
        _ => None,
    }
}

fn meta_info_get<'a>(meta: &'a [Value], keys: &[&str]) -> Option<&'a Value> {
    meta.iter().find_map(|entry| {
        let key = entry.get("key").and_then(|k| k.as_str())?.trim().to_ascii_lowercase();
        if keys.iter().any(|k| key == *k) {
            entry.get("value")
        } else {
            None
        }
    })
}

fn collect_template_ids(entry: &Value, meta: &[Value]) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    let push = |out: &mut Vec<String>, raw: &str| {
        let clean = raw.trim();
        if clean.contains(':') && clean.len() <= 96 && !out.iter().any(|t| t.eq_ignore_ascii_case(clean)) {
            out.push(clean.to_string());
        }
    };
    if let Some(grants) = entry.get("itemGrants").and_then(|v| v.as_array()) {
        for grant in grants {
            if let Some(tid) = grant.get("templateId").and_then(|v| v.as_str()) {
                push(&mut out, tid);
            }
        }
    }
    for key in ["templateIds", "template_ids", "templates"] {
        if let Some(arr) = entry.get(key).and_then(|v| v.as_array()) {
            for item in arr {
                if let Some(tid) = item.as_str() {
                    push(&mut out, tid);
                } else if let Some(tid) = item.get("templateId").and_then(|v| v.as_str()) {
                    push(&mut out, tid);
                }
            }
        }
    }
    if let Some(tid) = entry.get("templateId").and_then(|v| v.as_str()) {
        push(&mut out, tid);
    }
    for meta_entry in meta {
        let key = meta_entry
            .get("key")
            .and_then(|k| k.as_str())
            .unwrap_or("")
            .to_ascii_lowercase();
        if key.contains("template") {
            if let Some(tid) = meta_entry.get("value").and_then(|v| v.as_str()) {
                push(&mut out, tid);
            }
        }
    }
    out
}

fn parse_entry(raw: &Value, section_hint: Option<&str>) -> Option<SnapshotOffer> {
    let offer_id = raw
        .get("offerId")
        .or_else(|| raw.get("offerID"))
        .or_else(|| raw.get("offer_id"))
        .or_else(|| raw.get("id"))
        .and_then(|v| v.as_str())?
        .trim()
        .to_string();
    if offer_id.is_empty() || offer_id.len() > 160 {
        return None;
    }
    let meta_info: Vec<Value> = raw
        .get("metaInfo")
        .or_else(|| raw.get("meta_info"))
        .and_then(|v| v.as_array())
        .cloned()
        .unwrap_or_default();
    let template_ids = collect_template_ids(raw, &meta_info);
    let title = raw
        .get("title")
        .or_else(|| raw.get("displayName"))
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .unwrap_or_else(|| {
            template_ids
                .first()
                .and_then(|t| t.split(':').last())
                .unwrap_or(&offer_id)
                .to_string()
        });
    let description = raw
        .get("description")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .chars()
        .take(400)
        .collect::<String>();
    let dev_name = raw
        .get("devName")
        .or_else(|| raw.get("dev_name"))
        .and_then(|v| v.as_str())
        .map(str::to_string)
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| format!("ProjectR_{}", offer_id.replace(['/', ' ', ':'], "_")));
    let categories: Vec<String> = raw
        .get("categories")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|v| v.as_str())
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .take(8)
                .collect()
        })
        .unwrap_or_default();
    let bundle = raw
        .get("bundle")
        .and_then(|v| v.as_bool())
        .or_else(|| raw.get("isBundle").and_then(|v| v.as_bool()))
        .unwrap_or_else(|| {
            categories.iter().any(|c| c.eq_ignore_ascii_case("Bundle") || c.eq_ignore_ascii_case("CrossoverBundle"))
                || template_ids.len() > 1
        });
    if template_ids.is_empty() {
        return None;
    }
    let section = raw
        .get("section")
        .or_else(|| raw.get("sectionId"))
        .and_then(|v| v.as_str())
        .and_then(normalize_section_name)
        .or_else(|| section_hint.and_then(normalize_section_name))
        .or_else(|| {
            meta_info_get(&meta_info, &["sectionid", "section"])
                .and_then(|v| v.as_str())
                .and_then(normalize_section_name)
        })
        .unwrap_or_else(|| infer_section_for_template(&template_ids[0], bundle))
        .to_string();
    let regular_price = parse_i64(
        raw.get("regularPrice")
            .or_else(|| raw.get("regular_price"))
            .or_else(|| raw.get("basePrice"))
            .or_else(|| raw.get("price"))
            .or_else(|| meta_info_get(&meta_info, &["regularprice", "baseprice"])),
    )
    .unwrap_or(0)
    .clamp(0, 100_000);
    let final_price = parse_i64(
        raw.get("finalPrice")
            .or_else(|| raw.get("final_price"))
            .or_else(|| raw.get("price")),
    )
    .unwrap_or(regular_price)
    .clamp(0, 100_000)
    .min(if regular_price > 0 { regular_price } else { 100_000 });
    let tile_size = raw
        .get("tileSize")
        .or_else(|| raw.get("tile_size"))
        .and_then(|v| v.as_str())
        .map(str::to_string)
        .filter(|s| matches!(s.as_str(), "Normal" | "DoubleWide" | "TripleWide"))
        .or_else(|| {
            meta_info_get(&meta_info, &["tilesize"])
                .and_then(|v| v.as_str())
                .map(str::to_string)
                .filter(|s| matches!(s.as_str(), "Normal" | "DoubleWide" | "TripleWide"))
        })
        .unwrap_or_else(|| {
            if bundle && template_ids.len() >= 3 {
                "TripleWide".to_string()
            } else if bundle {
                "DoubleWide".to_string()
            } else {
                "Normal".to_string()
            }
        });
    let giftable = raw
        .get("giftable")
        .and_then(|v| v.as_bool())
        .or_else(|| raw.get("giftInfo").and_then(|g| g.get("isGiftable")).and_then(|v| v.as_bool()))
        .unwrap_or_else(|| {
            !categories.iter().any(|c| {
                let l = c.to_ascii_lowercase();
                l.contains("notgiftable") || l.contains("no gift") || l.contains("currency")
            })
        });

    Some(SnapshotOffer {
        offer_id,
        dev_name,
        title: title.chars().take(96).collect(),
        description,
        section,
        template_ids,
        regular_price,
        final_price,
        bundle,
        tile_size,
        categories,
        giftable,
        meta_info,
    })
}

/// Parse a standard `catalog.json` snapshot (or compact `sections` / `offers` form).
pub fn parse_catalog_snapshot(root: &Value) -> Result<Vec<SnapshotOffer>, String> {
    let root = root.get("snapshot").unwrap_or(root);
    let mut out: Vec<SnapshotOffer> = Vec::new();
    let mut push = |offer: Option<SnapshotOffer>| {
        if let Some(offer) = offer {
            if out.len() < 500 && !out.iter().any(|o| o.offer_id == offer.offer_id) {
                out.push(offer);
            }
        }
    };

    if let Some(storefronts) = root.get("storefronts").and_then(|v| v.as_array()) {
        for storefront in storefronts {
            let hint = storefront.get("name").and_then(|v| v.as_str());
            let entries = storefront
                .get("catalogEntries")
                .or_else(|| storefront.get("entries"))
                .or_else(|| storefront.get("offers"))
                .and_then(|v| v.as_array());
            if let Some(entries) = entries {
                for entry in entries {
                    push(parse_entry(entry, hint));
                }
            }
        }
    } else if let Some(sections) = root.get("sections").and_then(|v| v.as_array()) {
        for section in sections {
            let hint = section.get("name").and_then(|v| v.as_str());
            let entries = section
                .get("offers")
                .or_else(|| section.get("catalogEntries"))
                .or_else(|| section.get("entries"))
                .and_then(|v| v.as_array());
            if let Some(entries) = entries {
                for entry in entries {
                    push(parse_entry(entry, hint));
                }
            }
        }
    } else if let Some(offers) = root
        .get("offers")
        .or_else(|| root.get("catalogEntries"))
        .and_then(|v| v.as_array())
    {
        for entry in offers {
            push(parse_entry(entry, None));
        }
    } else if root.is_array() {
        if let Some(arr) = root.as_array() {
            for entry in arr {
                push(parse_entry(entry, None));
            }
        }
    } else if root.get("offerId").is_some() {
        push(parse_entry(root, None));
    } else {
        return Err(
            "Snapshot must contain storefronts[], sections[], offers[] or catalogEntries[]."
                .to_string(),
        );
    }

    if out.is_empty() {
        return Err("Snapshot has no valid offers with template ids.".to_string());
    }
    Ok(out)
}

fn price_for_template(template_id: &str) -> i64 {
    let lower = template_id.to_ascii_lowercase();
    if lower.starts_with("athenacharacter:") {
        1500
    } else if lower.starts_with("athenadance:") {
        500
    } else if lower.starts_with("athenapickaxe:") {
        800
    } else if lower.starts_with("athenaglider:") {
        800
    } else if lower.starts_with("athenaitemwrap:") {
        500
    } else if lower.starts_with("athenabackpack:") {
        1000
    } else if lower.starts_with("athenaskydivecontrail:") {
        300
    } else if lower.starts_with("athenaspray:") || lower.starts_with("athenaemoji:") {
        300
    } else if lower.starts_with("athenamusicpack:") || lower.starts_with("athenaloadingscreen:") {
        200
    } else if lower.starts_with("sparkssong:") {
        500
    } else if lower.starts_with("sparks") {
        800
    } else if lower.starts_with("cosmeticshoes:") || lower.starts_with("athenashoes:") {
        1000
    } else if lower.starts_with("cosmeticcompanion:") || lower.starts_with("athenapetcarrier:") {
        1000
    } else if lower.starts_with("vehiclecosmetics") || lower.starts_with("carskin") {
        1400
    } else if lower.starts_with("juno") || lower.starts_with("bean") {
        1200
    } else {
        800
    }
}

fn is_released_index_item(item: &Value) -> bool {
    let released = item
        .get("isReleased")
        .or_else(|| item.get("is_released"))
        .and_then(|v| v.as_bool())
        .unwrap_or(false);
    if !released {
        return false;
    }
    let name = item
        .get("name")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    let id = item
        .get("id")
        .or_else(|| item.get("templateId"))
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    if name.is_empty() || id.is_empty() {
        return false;
    }
    let blocked = [
        "tbd", "tba", "placeholder", "unreleased", "coming soon", "scrapped", "removed",
        "staging", "encrypted", "do not ship", "do not use", "debug", "devonly", "dev only",
        "devtest", "npc_", "test_character", "ph_placeholder", "default",
    ];
    if blocked.iter().any(|token| name.contains(token) || id.contains(token)) {
        return false;
    }
    let blocked_words = [
        "tbd", "tba", "dev", "test", "placeholder", "unreleased", "wip", "proto", "dummy",
        "unknown", "default", "npc",
    ];
    let has_blocked_word = |text: &str| {
        let lower = text.to_ascii_lowercase();
        lower
            .split(|c: char| !c.is_ascii_alphanumeric())
            .any(|word| blocked_words.contains(&word))
    };
    !has_blocked_word(&name) && !has_blocked_word(&id)
}

fn released_candidates_from_index(index: &Value) -> Vec<(String, String)> {
    let mut items: Vec<(String, String)> = Vec::new();
    let mut push = |template_id: &str, name: &str| {
        let tid = template_id.trim();
        if !tid.contains(':') || tid.len() > 96 {
            return;
        }
        if items.iter().any(|(existing, _)| existing.eq_ignore_ascii_case(tid)) {
            return;
        }
        items.push((tid.to_string(), name.trim().chars().take(80).collect()));
    };
    if let Some(map) = index.get("itemsById").and_then(|v| v.as_object()) {
        for value in map.values() {
            if !is_released_index_item(value) {
                continue;
            }
            let tid = value
                .get("templateId")
                .or_else(|| value.get("id"))
                .and_then(|v| v.as_str())
                .unwrap_or("");
            let name = value.get("name").and_then(|v| v.as_str()).unwrap_or("");
            push(tid, name);
        }
    }
    if let Some(arr) = index.get("items").and_then(|v| v.as_array()) {
        for value in arr {
            if !is_released_index_item(value) {
                continue;
            }
            let tid = value
                .get("templateId")
                .or_else(|| value.get("id"))
                .and_then(|v| v.as_str())
                .unwrap_or("");
            let name = value.get("name").and_then(|v| v.as_str()).unwrap_or("");
            push(tid, name);
        }
    }
    items.sort_by(|a, b| a.0.cmp(&b.0));
    items
}

fn fallback_candidates() -> Vec<(String, String)> {
    vec![
        ("AthenaCharacter:CID_C5S4_Doom_Armor".to_string(), "Doom".to_string()),
        ("AthenaCharacter:CID_C5S4_Gwenpool_Backport".to_string(), "Gwenpool".to_string()),
        ("AthenaCharacter:CID_028_Athena_Commando_F".to_string(), "Renegade Raider".to_string()),
        ("AthenaCharacter:CID_690_Athena_Commando_M_Midas_Gold".to_string(), "Midas".to_string()),
        ("AthenaPickaxe:Pickaxe_ID_013_Teslacoil".to_string(), "Raider's Revenge".to_string()),
        ("AthenaDance:EID_Floss".to_string(), "Floss".to_string()),
        ("AthenaItemWrap:Wrap_253_NeonParty".to_string(), "Neon Party Wrap".to_string()),
        ("AthenaBackpack:BID_093_Celestial".to_string(), "Celestial Back Bling".to_string()),
        ("AthenaGlider:Glider_ID_001".to_string(), "Default Glider".to_string()),
        ("CosmeticShoes:Shoes_AirJordan1_BlackToe".to_string(), "Air Jordan 1 Black Toe".to_string()),
        ("CosmeticCompanion:Companion_Louis".to_string(), "Louis".to_string()),
        ("VehicleCosmetics_Body:CarBody_Octane_Classic".to_string(), "Octane Classic".to_string()),
        ("SparksGuitar:Sparks_AgarBelly_Guitar".to_string(), "Agar Belly Guitar".to_string()),
        ("SparksSong:sid_Ember_Island".to_string(), "Ember Island — The Less I Know".to_string()),
        ("AthenaCharacter:CID_017_Athena_Commando_M".to_string(), "Aerial Assault Trooper".to_string()),
        ("AthenaCharacter:CID_035_Athena_Commando_M_Medieval".to_string(), "Black Knight".to_string()),
    ]
}

fn section_quotas() -> Vec<(&'static str, usize)> {
    vec![
        ("Featured", 4),
        ("Daily", 6),
        ("JamTracks", 2),
        ("LEGO", 2),
        ("Vehicles", 2),
        ("Kicks", 2),
        ("Sidekicks", 2),
        ("CrossoverBundles", 1),
        ("SpecialOffers", 1),
    ]
}

/// Build a deterministic daily snapshot from a parsed cosmetic index.
/// Only officially released items are used. The same day always gives the
/// same rotation on every client.
pub fn auto_rotate_from_index(index: Option<&Value>, day: &str) -> Vec<SnapshotOffer> {
    let mut candidates = index
        .map(released_candidates_from_index)
        .unwrap_or_default();
    if candidates.is_empty() {
        candidates = fallback_candidates();
    }
    let mut offers: Vec<SnapshotOffer> = Vec::new();
    let mut used: Vec<String> = Vec::new();

    let mut pick_for_section = |section: &str, count: usize, offers: &mut Vec<SnapshotOffer>| {
        let mut pool: Vec<(u64, usize)> = candidates
            .iter()
            .enumerate()
            .filter(|(_, (tid, _))| {
                if used.iter().any(|u| u.eq_ignore_ascii_case(tid)) {
                    return false;
                }
                let l = tid.to_ascii_lowercase();
                let specialized = l.starts_with("sparkssong:")
                    || l.starts_with("sparks")
                    || l.starts_with("juno")
                    || l.starts_with("bean")
                    || l.starts_with("vehiclecosmetics")
                    || l.starts_with("carskin")
                    || l.starts_with("cosmeticshoes:")
                    || l.starts_with("athenashoes:")
                    || l.starts_with("cosmeticcompanion:")
                    || l.starts_with("athenapetcarrier:");
                match section {
                    "JamTracks" => l.starts_with("sparkssong:") || l.starts_with("sparks"),
                    "LEGO" => l.starts_with("juno") || l.starts_with("bean"),
                    "Vehicles" => l.starts_with("vehiclecosmetics") || l.starts_with("carskin"),
                    "Kicks" => l.starts_with("cosmeticshoes:") || l.starts_with("athenashoes:"),
                    "Sidekicks" => l.starts_with("cosmeticcompanion:") || l.starts_with("athenapetcarrier:"),
                    _ => !specialized,
                }
            })
            .map(|(idx, (tid, _))| (fnv1a(&format!("{day}:{section}:{tid}")), idx))
            .collect();
        pool.sort_by_key(|(hash, _)| *hash);
        for (_, idx) in pool.into_iter().take(count) {
            let (tid, name) = &candidates[idx];
            if used.iter().any(|u| u.eq_ignore_ascii_case(tid)) {
                continue;
            }
            used.push(tid.clone());
            let regular = price_for_template(tid);
            let bundle = section == "CrossoverBundles";
            let offer_id = format!(
                "daily_{}_{}_{}",
                day.replace('-', ""),
                normalize_token(section),
                normalize_token(tid.split(':').last().unwrap_or(tid))
            );
            offers.push(SnapshotOffer {
                offer_id,
                dev_name: format!(
                    "ProjectR_{}_{}",
                    day.replace('-', ""),
                    normalize_token(tid.split(':').last().unwrap_or(tid))
                ),
                title: name.clone(),
                description: format!("{section} rotation for {day}"),
                section: section.to_string(),
                template_ids: vec![tid.clone()],
                regular_price: regular,
                final_price: regular,
                bundle,
                tile_size: if bundle { "DoubleWide".to_string() } else { "Normal".to_string() },
                categories: vec![section.to_string()],
                giftable: true,
                meta_info: Vec::new(),
            });
        }
    };

    for (section, quota) in section_quotas() {
        if section == "SpecialOffers" {
            continue;
        }
        pick_for_section(section, quota, &mut offers);
    }

    // Special Offers: 20% discount on the first Featured / Daily offer.
    if let Some(source) = offers
        .iter()
        .find(|o| o.section == "Featured" || o.section == "Daily")
        .cloned()
    {
        let discounted = (source.regular_price * 80 / 100).max(1);
        offers.push(SnapshotOffer {
            offer_id: format!("{}_special", source.offer_id),
            dev_name: format!("{}_SpecialOffer", source.dev_name),
            title: format!("{} — Special Offer", source.title),
            description: format!("20% off today ({day})"),
            section: "SpecialOffers".to_string(),
            template_ids: source.template_ids.clone(),
            regular_price: source.regular_price,
            final_price: discounted,
            bundle: source.bundle,
            tile_size: source.tile_size.clone(),
            categories: vec!["SpecialOffer".to_string()],
            giftable: source.giftable,
            meta_info: source.meta_info.clone(),
        });
    }

    offers
}

/// Load the local cosmetic index from disk (missing or invalid returns None).
pub fn load_local_cosmetic_index() -> Option<Value> {
    let raw = std::fs::read_to_string(LOCAL_COSMETIC_INDEX_PATH).ok()?;
    serde_json::from_str::<Value>(&raw).ok()
}

pub fn build_daily_snapshot(day: &str) -> Vec<SnapshotOffer> {
    let index = load_local_cosmetic_index();
    auto_rotate_from_index(index.as_ref(), day)
}

pub fn snapshot_day(now: DateTime<Utc>) -> String {
    now.format("%Y-%m-%d").to_string()
}

pub fn snapshot_to_json(day: &str, source: &str, offers: &[SnapshotOffer]) -> Value {
    serde_json::to_value(StoredShopSnapshot {
        day: day.to_string(),
        source: source.to_string(),
        generated_at: Utc::now(),
        offers: offers.to_vec(),
    })
    .unwrap_or_else(|_| json!({}))
}

pub fn parse_stored_snapshot(raw: &str) -> Option<StoredShopSnapshot> {
    serde_json::from_str::<StoredShopSnapshot>(raw).ok()
}

fn owned_template_count(vault: &AccountVault, offer: &SnapshotOffer) -> usize {
    if vault.progression_mode == ProgressionMode::UnlockAll {
        return offer.template_ids.len();
    }
    let Some(athena) = vault.profiles.get("athena") else {
        return 0;
    };
    offer
        .template_ids
        .iter()
        .filter(|tid| crate::shop_ai::items_contain_template(&athena.items, tid))
        .count()
}

/// Dynamic bundle pricing: owned items are deducted from the bundle price.
pub fn effective_price(vault: &AccountVault, offer: &SnapshotOffer) -> (i64, usize, usize) {
    if is_free_pack_offer(offer) {
        return (0, 0, 0);
    }
    let total = offer.template_ids.len();
    let owned = owned_template_count(vault, offer);
    if total == 0 {
        return (offer.final_price.max(0), 0, 0);
    }
    if vault.progression_mode == ProgressionMode::UnlockAll || owned >= total {
        return (0, owned, total);
    }
    if !offer.bundle || owned == 0 {
        return (offer.final_price.max(0), owned, total);
    }
    let remaining = (total - owned) as i64;
    let base = if offer.final_price > 0 { offer.final_price } else { offer.regular_price };
    let prorated = (base.max(0) * remaining) / (total as i64);
    (prorated.max(0), owned, total)
}

fn display_asset_path(offer_id: &str) -> String {
    let safe: String = offer_id
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '_' })
        .collect();
    format!("/Game/Catalog/DisplayAssets/DA_Featured_{safe}")
}

fn new_display_asset_path(offer_id: &str) -> String {
    let safe: String = offer_id
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '_' })
        .collect();
    format!("/Game/Catalog/DisplayAssets/DAv2_{safe}")
}

/// Build the live-style `GET /fortnite/api/storefront/v2/catalog` payload.
pub fn build_live_storefront(
    offers: &[SnapshotOffer],
    vault: &AccountVault,
    rotation_id: &str,
    source: &str,
) -> Value {
    let now = Utc::now();
    let mut sections: Vec<Value> = Vec::new();
    for section_name in SECTION_ORDER {
        let entries: Vec<Value> = offers
            .iter()
            .filter(|o| o.section == *section_name)
            .map(|offer| {
                let (final_price, owned_count, total_count) = effective_price(vault, offer);
                let owned_all = total_count > 0 && owned_count >= total_count;
                let mut meta = vec![
                    json!({ "key": "SectionId", "value": offer.section }),
                    json!({ "key": "TileSize", "value": offer.tile_size }),
                    json!({ "key": "OfferId", "value": offer.offer_id }),
                    json!({ "key": "DisplayAssetPath", "value": display_asset_path(&offer.offer_id) }),
                ];
                for (idx, tid) in offer.template_ids.iter().enumerate() {
                    meta.push(json!({ "key": format!("TemplateId{idx}"), "value": tid }));
                }
                for extra in &offer.meta_info {
                    if extra.get("key").is_some() && extra.get("value").is_some() {
                        meta.push(extra.clone());
                    }
                }
                let can_gift = offer.giftable && !owned_all;
                let mut item_grants: Vec<Value> = offer
                    .template_ids
                    .iter()
                    .map(|tid| json!({ "templateId": tid, "quantity": 1 }))
                    .collect();
                if is_free_pack_offer(offer) {
                    let vbucks_grant = meta_i64(&offer.meta_info, "VbucksAmount");
                    if vbucks_grant > 0 {
                        item_grants.push(json!({
                            "templateId": "Currency:MtxPurchased",
                            "quantity": vbucks_grant
                        }));
                    }
                }
                json!({
                    "offerId": offer.offer_id,
                    "devName": offer.dev_name,
                    "title": offer.title,
                    "description": offer.description,
                    "displayAssetPath": display_asset_path(&offer.offer_id),
                    "newDisplayAssetPath": new_display_asset_path(&offer.offer_id),
                    "tileSize": offer.tile_size,
                    "sectionId": offer.section,
                    "categories": offer.categories,
                    "metaInfo": meta,
                    "itemGrants": item_grants,
                    "regularPrice": offer.regular_price,
                    "finalPrice": final_price,
                    "basePrice": offer.regular_price,
                    "currencyType": "V-Bucks",
                    "bundle": offer.bundle,
                    "owned": owned_all,
                    "ownedCount": owned_count,
                    "totalCount": total_count,
                    "giftable": offer.giftable,
                    "giftInfo": {
                        "isGiftable": offer.giftable,
                        "canGiftNow": can_gift,
                        "giftCode": "GiftCatalogEntry",
                        "giftLimit": if offer.giftable { 5 } else { 0 }
                    }
                })
            })
            .collect();
        if entries.is_empty() {
            continue;
        }
        sections.push(json!({
            "name": section_name,
            "sectionId": section_name,
            "catalogEntries": entries,
        }));
    }

    json!({
        "refreshIntervalHrs": 24,
        "dailyPurchaseHrs": 24,
        "expiration": now + Duration::hours(24),
        "rotationId": rotation_id,
        "generatedAt": now,
        "source": source,
        "storefronts": sections,
    })
}

pub fn find_snapshot_offer<'a>(offers: &'a [SnapshotOffer], offer_id: &str) -> Option<&'a SnapshotOffer> {
    offers.iter().find(|o| o.offer_id == offer_id)
}

/// Buy a snapshot-backed offer with the same rules as ShopAI purchases:
/// exact price check, wallet cap, owned-item bundle deduction, Unlock All guard.
pub fn purchase_from_offers(
    vault: &mut AccountVault,
    offers: &[SnapshotOffer],
    offer_id: &str,
    expected_total_price: i64,
) -> Result<PurchaseHistoryEntry, String> {
    let offer = find_snapshot_offer(offers, offer_id)
        .ok_or_else(|| format!("Offer not found in shop catalog: {offer_id}"))?
        .clone();
    if is_free_pack_offer(&offer) {
        return purchase_free_pack(vault, &offer, expected_total_price);
    }
    if vault.progression_mode == ProgressionMode::UnlockAll {
        return Err(format!("All items in {} are already owned (Unlock All active).", offer.offer_id));
    }
    let (effective_price, owned_count, total_count) = effective_price(vault, &offer);
    if total_count > 0 && owned_count >= total_count {
        return Err(format!("All items in {} are already owned.", offer.offer_id));
    }
    if expected_total_price != effective_price {
        return Err(format!(
            "Price mismatch for {}: expected {}, actual {}",
            offer.offer_id, expected_total_price, effective_price
        ));
    }
    if vault.vbucks < effective_price {
        return Err(format!(
            "Insufficient V-Bucks: have {}, need {}",
            vault.vbucks, effective_price
        ));
    }
    vault.vbucks = (vault.vbucks - effective_price).clamp(0, 250_000);
    let now = Utc::now();
    if let Some(cc) = vault.profiles.get_mut("common_core") {
        if let Some(mtx) = cc.items.get_mut("Currency:MtxPurchased") {
            mtx.quantity = vault.vbucks;
        }
        cc.rvn += 1;
        cc.command_revision += 1;
        cc.updated = now;
    }
    if let Some(athena) = vault.profiles.get_mut("athena") {
        for tid in &offer.template_ids {
            if !crate::shop_ai::items_contain_template(&athena.items, tid) {
                athena.items.insert(
                    tid.clone(),
                    McpItem {
                        template_id: tid.clone(),
                        attributes: json!({
                            "item_seen": false,
                            "purchased_via": "Item Shop",
                            "offer_id": offer.offer_id
                        }),
                        quantity: 1,
                    },
                );
            }
        }
        athena.rvn += 1;
        athena.command_revision += 1;
        athena.updated = now;
    }
    let entry = PurchaseHistoryEntry {
        purchase_id: Uuid::new_v4().to_string(),
        offer_id: offer.offer_id,
        template_ids: offer.template_ids,
        total_mtx_paid: effective_price,
        purchased_at: now,
        refunded: false,
        free_undo_eligible_until: now + Duration::hours(24),
    };
    vault.purchase_history.push(entry.clone());
    vault.updated_at = now;
    Ok(entry)
}

/// Claim a free built-in pack (V-Bucks, Crew, money pack/Level Up pack). Always
/// free, always allowed in Unlock All, repeatable for V-Bucks packs, and grants
/// V-Bucks (clamped to the 250,000 wallet cap), cosmetics, Battle Pass levels and
/// premium unlocks.
fn purchase_free_pack(
    vault: &mut AccountVault,
    offer: &SnapshotOffer,
    expected_total_price: i64,
) -> Result<PurchaseHistoryEntry, String> {
    if expected_total_price != 0 {
        return Err(format!(
            "Price mismatch for {}: expected {}, actual 0",
            offer.offer_id, expected_total_price
        ));
    }
    let now = Utc::now();
    let vbucks_grant = meta_i64(&offer.meta_info, "VbucksAmount").clamp(0, 250_000);
    vault.vbucks = vault.vbucks.saturating_add(vbucks_grant).clamp(0, 250_000);
    if let Some(cc) = vault.profiles.get_mut("common_core") {
        if let Some(mtx) = cc.items.get_mut("Currency:MtxPurchased") {
            mtx.quantity = vault.vbucks;
        }
        cc.rvn += 1;
        cc.command_revision += 1;
        cc.updated = now;
    }
    if let Some(athena) = vault.profiles.get_mut("athena") {
        for tid in &offer.template_ids {
            if tid.trim().is_empty() || tid.starts_with("Currency:") {
                continue;
            }
            if !crate::shop_ai::items_contain_template(&athena.items, tid) {
                athena.items.insert(
                    tid.clone(),
                    McpItem {
                        template_id: tid.clone(),
                        attributes: json!({
                            "item_seen": false,
                            "purchased_via": "Item Shop",
                            "offer_id": offer.offer_id
                        }),
                        quantity: 1,
                    },
                );
            }
        }
        athena.rvn += 1;
        athena.command_revision += 1;
        athena.updated = now;
    }
    let pass_levels = meta_i64(&offer.meta_info, "PassLevels").clamp(0, 1_000) as u32;
    if pass_levels > 0 {
        let _ = crate::lobby::grant_pass_levels(vault, pass_levels);
    }
    if meta_bool(&offer.meta_info, "GrantPassPremium") {
        let _ = crate::lobby::grant_pass_premium_all(vault);
    }
    let entry = PurchaseHistoryEntry {
        purchase_id: Uuid::new_v4().to_string(),
        offer_id: offer.offer_id.clone(),
        template_ids: offer.template_ids.clone(),
        total_mtx_paid: 0,
        purchased_at: now,
        refunded: false,
        free_undo_eligible_until: now + Duration::hours(24),
    };
    vault.purchase_history.push(entry.clone());
    vault.updated_at = now;
    Ok(entry)
}

pub fn snapshot_counts(offers: &[SnapshotOffer]) -> Value {
    let mut counts = serde_json::Map::new();
    for section in SECTION_ORDER {
        counts.insert(
            (*section).to_string(),
            json!(offers.iter().filter(|o| o.section == *section).count()),
        );
    }
    json!({
        "total": offers.len(),
        "sections": counts,
        "bundles": offers.iter().filter(|o| o.bundle).count(),
        "giftable": offers.iter().filter(|o| o.giftable).count(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn test_vault(mode: ProgressionMode) -> AccountVault {
        crate::catalog::build_default_vault("ProjectR_OfflineUser", "mcarmiela", mode, 13_500, 3)
    }

    #[test]
    fn parses_live_storefront_snapshot_with_grants_meta_and_sections() {
        let raw = json!({
            "storefronts": [
                {
                    "name": "Featured",
                    "catalogEntries": [
                        {
                            "offerId": "v44_featured_doom",
                            "devName": "Featured_Doom",
                            "title": "Doom Bundle",
                            "description": "Doom",
                            "itemGrants": [
                                { "templateId": "AthenaCharacter:CID_C5S4_Doom_Armor", "quantity": 1 },
                                { "templateId": "AthenaItemWrap:Wrap_C5S4_ArcaneForge", "quantity": 1 },
                                { "templateId": "AthenaMusicPack:MusicPack_C5S4_AbsoluteDoom", "quantity": 1 }
                            ],
                            "regularPrice": 2800,
                            "finalPrice": 2400,
                            "categories": ["Bundle"],
                            "metaInfo": [{ "key": "TileSize", "value": "TripleWide" }]
                        }
                    ]
                },
                {
                    "name": "Jam Tracks",
                    "catalogEntries": [
                        {
                            "offerId": "v44_jam_1",
                            "title": "Jam Track",
                            "templateIds": ["SparksSong:sid_1"],
                            "price": 500,
                            "giftable": false
                        }
                    ]
                }
            ]
        });
        let offers = parse_catalog_snapshot(&raw).unwrap();
        assert_eq!(offers.len(), 2);
        assert_eq!(offers[0].section, "Featured");
        assert!(offers[0].bundle);
        assert_eq!(offers[0].tile_size, "TripleWide");
        assert_eq!(offers[0].final_price, 2400);
        assert_eq!(offers[0].template_ids.len(), 3);
        assert_eq!(offers[1].section, "JamTracks");
        assert!(!offers[1].giftable);
        assert!(parse_catalog_snapshot(&json!({})).is_err());
        assert!(parse_catalog_snapshot(&json!({ "offers": [{ "offerId": "x" }] })).is_err());
    }

    #[test]
    fn storefront_deducts_owned_items_and_marks_gifts() {
        let offers = vec![
            SnapshotOffer {
                offer_id: "bundle_a".to_string(),
                dev_name: "Bundle_A".to_string(),
                title: "Bundle A".to_string(),
                description: String::new(),
                section: "CrossoverBundles".to_string(),
                template_ids: vec![
                    "AthenaCharacter:CID_028_Athena_Commando_F".to_string(),
                    "AthenaPickaxe:Pickaxe_ID_013_Teslacoil".to_string(),
                ],
                regular_price: 2000,
                final_price: 2000,
                bundle: true,
                tile_size: "DoubleWide".to_string(),
                categories: vec!["Bundle".to_string()],
                giftable: true,
                meta_info: vec![],
            },
            SnapshotOffer {
                offer_id: "solo_a".to_string(),
                dev_name: "Solo_A".to_string(),
                title: "Solo A".to_string(),
                description: String::new(),
                section: "Daily".to_string(),
                template_ids: vec!["AthenaDance:EID_Floss".to_string()],
                regular_price: 500,
                final_price: 500,
                bundle: false,
                tile_size: "Normal".to_string(),
                categories: vec!["Daily".to_string()],
                giftable: true,
                meta_info: vec![],
            },
        ];
        let mut vault = test_vault(ProgressionMode::Progression);
        // Own one half of the bundle.
        let athena = vault.profiles.get_mut("athena").unwrap();
        athena.items.insert(
            "AthenaPickaxe:Pickaxe_ID_013_Teslacoil".to_string(),
            project_r_shared::McpItem {
                template_id: "AthenaPickaxe:Pickaxe_ID_013_Teslacoil".to_string(),
                attributes: json!({}),
                quantity: 1,
            },
        );
        let (price, owned, total) = effective_price(&vault, &offers[0]);
        assert_eq!(owned, 1);
        assert_eq!(total, 2);
        assert_eq!(price, 1000);
        let storefront = build_live_storefront(&offers, &vault, "rot_1", "snapshot");
        let sections = storefront["storefronts"].as_array().unwrap();
        assert_eq!(sections.len(), 2);
        let bundle_section = sections
            .iter()
            .find(|s| s["name"] == json!("CrossoverBundles"))
            .expect("crossover bundles section");
        let daily_section = sections
            .iter()
            .find(|s| s["name"] == json!("Daily"))
            .expect("daily section");
        let bundle = &bundle_section["catalogEntries"][0];
        assert_eq!(bundle["finalPrice"], json!(1000));
        assert_eq!(bundle["giftInfo"]["canGiftNow"], json!(true));
        assert!(bundle["displayAssetPath"].as_str().unwrap().starts_with("/Game/Catalog/DisplayAssets/DA_Featured_"));
        assert!(bundle["newDisplayAssetPath"].as_str().unwrap().starts_with("/Game/Catalog/DisplayAssets/DAv2_"));
        assert_eq!(daily_section["catalogEntries"][0]["finalPrice"], json!(500));
        // Unlock All: every offer is owned and not giftable.
        let unlock = test_vault(ProgressionMode::UnlockAll);
        let sf = build_live_storefront(&offers, &unlock, "rot_2", "snapshot");
        let b = &sf["storefronts"][0]["catalogEntries"][0];
        assert_eq!(b["finalPrice"], json!(0));
        assert_eq!(b["owned"], json!(true));
        assert_eq!(b["giftInfo"]["canGiftNow"], json!(false));
    }

    #[test]
    fn daily_auto_rotation_is_deterministic_and_released_only() {
        let index = json!({
            "itemsById": {
                "cid_ok": { "templateId": "AthenaCharacter:CID_028_Athena_Commando_F", "name": "Renegade Raider", "isReleased": true },
                "cid_tbd": { "templateId": "AthenaCharacter:CID_TBD_Test", "name": "TBD Outfit", "isReleased": true },
                "cid_unrel": { "templateId": "AthenaCharacter:CID_Future", "name": "Future Outfit", "isReleased": false },
                "eid_ok": { "templateId": "AthenaDance:EID_Floss", "name": "Floss", "isReleased": true },
                "jam_ok": { "templateId": "SparksSong:sid_1", "name": "Jam One", "isReleased": true },
                "jam_dev": { "templateId": "SparksSong:sid_dev", "name": "dev track", "isReleased": true }
            }
        });
        let a = auto_rotate_from_index(Some(&index), "2027-01-01");
        let b = auto_rotate_from_index(Some(&index), "2027-01-01");
        assert_eq!(a, b);
        assert!(!a.is_empty());
        assert!(a.iter().all(|o| !o.template_ids.iter().any(|t| t.contains("TBD") || t.contains("Future") || t.contains("sid_dev"))));
        assert!(a.iter().any(|o| o.section == "Featured"));
        assert!(a.iter().any(|o| o.section == "SpecialOffers"));
        assert!(a.iter().any(|o| o.section == "JamTracks"));
        let special = a.iter().find(|o| o.section == "SpecialOffers").unwrap();
        assert!(special.final_price < special.regular_price);
        let fallback = auto_rotate_from_index(None, "2027-01-01");
        assert!(!fallback.is_empty());
    }

    #[test]
    fn stored_snapshot_round_trips() {
        let offers = auto_rotate_from_index(None, "2027-01-01");
        let value = snapshot_to_json("2027-01-01", "import", &offers);
        let parsed = parse_stored_snapshot(&value.to_string()).unwrap();
        assert_eq!(parsed.day, "2027-01-01");
        assert_eq!(parsed.offers.len(), offers.len());
        let counts = snapshot_counts(&offers);
        assert_eq!(counts["total"], json!(offers.len()));
    }

    #[test]
    fn free_packs_keep_original_price_and_grant_for_zero() {
        let offers = with_free_store_offers(auto_rotate_from_index(None, "2027-01-01"));
        assert_eq!(offers.iter().filter(|o| o.offer_id == "free_vbucks_13500").count(), 1);
        let pack = offers.iter().find(|o| o.offer_id == "free_vbucks_13500").unwrap();
        assert_eq!(pack.regular_price, 9999);
        assert_eq!(pack.final_price, 0);
        let mut vault = test_vault(ProgressionMode::UnlockAll);
        vault.vbucks = 240_000;
        let (price, owned, total) = effective_price(&vault, pack);
        assert_eq!((price, owned, total), (0, 0, 0));
        let storefront = build_live_storefront(&offers, &vault, "rot", "daily_auto");
        let sections = storefront["storefronts"].as_array().unwrap();
        let vb_section = sections.iter().find(|s| s["name"] == json!("V-Bucks")).expect("V-Bucks section");
        let entry = vb_section["catalogEntries"]
            .as_array()
            .unwrap()
            .iter()
            .find(|e| e["offerId"] == json!("free_vbucks_13500"))
            .unwrap();
        assert_eq!(entry["regularPrice"], json!(9999));
        assert_eq!(entry["finalPrice"], json!(0));
        assert_eq!(entry["owned"], json!(false));
        let receipt = purchase_from_offers(&mut vault, &offers, "free_vbucks_13500", 0).unwrap();
        assert_eq!(receipt.total_mtx_paid, 0);
        assert_eq!(vault.vbucks, 250_000);
        let cc = vault.profiles.get("common_core").unwrap();
        assert_eq!(cc.items.get("Currency:MtxPurchased").unwrap().quantity, 250_000);
        // Repeatable, wallet stays capped.
        purchase_from_offers(&mut vault, &offers, "free_vbucks_1000", 0).unwrap();
        assert_eq!(vault.vbucks, 250_000);
        assert!(purchase_from_offers(&mut vault, &offers, "free_vbucks_1000", 999).is_err());
    }

    #[test]
    fn free_crew_and_level_up_pack_grant_items_levels_and_premium() {
        let offers = free_store_offers();
        let mut prog = test_vault(ProgressionMode::Progression);
        let crew = offers.iter().find(|o| o.offer_id == "free_crew_pack").unwrap();
        assert_eq!(crew.regular_price, 1199);
        assert_eq!(crew.section, "Crew");
        purchase_from_offers(&mut prog, &offers, "free_crew_pack", 0).unwrap();
        let athena = prog.profiles.get("athena").unwrap();
        assert!(athena.items.contains_key("AthenaCharacter:CID_C5S4_Gwenpool_Backport"));
        assert!(athena.items.contains_key("AthenaBackpack:BID_093_Celestial"));
        assert_eq!(prog.vbucks, 14_500);
        assert!(prog.lobby.passes.infinite.premium);
        assert!(prog.lobby.passes.og.premium);
        assert!(prog.lobby.passes.lego.premium);
        assert!(prog.lobby.passes.festival.premium);
        purchase_from_offers(&mut prog, &offers, "free_level_up_pack", 0).unwrap();
        assert!(prog.lobby.passes.infinite.level >= 25);
        // Starter Pack grants 600 V-Bucks and the outfit only once.
        purchase_from_offers(&mut prog, &offers, "free_starter_pack", 0).unwrap();
        assert_eq!(prog.vbucks, 14_500 + 600);
        purchase_from_offers(&mut prog, &offers, "free_starter_pack", 0).unwrap();
        assert_eq!(prog.vbucks, 14_500 + 1_200);
    }
}
