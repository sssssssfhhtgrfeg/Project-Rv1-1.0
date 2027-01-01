use image::{imageops, Rgba, RgbaImage};
use imageproc::drawing::draw_filled_rect_mut;
use imageproc::rect::Rect;
use reqwest::Client;
use scraper::{Html, Selector};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use std::fs;
use std::io::Cursor;
use std::path::Path;
use std::sync::OnceLock;

const ICONS_DIR: &str = "cache/cosmetics/icons";
const META_CACHE_FILE: &str = "cache/cosmetics/metadata_index.json";
const GG_ITEMS_FILE: &str = "cache/cosmetics/fortnite_gg_items.json";
const MAX_DISCORD_BYTES: usize = 7_800_000;
const PNG_MAGIC_BYTES: [u8; 8] = [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A];

pub fn is_png_magic_bytes(bytes: &[u8]) -> bool {
    bytes.len() >= PNG_MAGIC_BYTES.len() && bytes[..PNG_MAGIC_BYTES.len()] == PNG_MAGIC_BYTES
}

pub fn is_allowed_png_url(url: &str) -> bool {
    let trimmed = url.trim();
    let lower = trimmed.to_ascii_lowercase();
    if !(trimmed.starts_with("https://") || trimmed.starts_with("http://127.0.0.1")) {
        return false;
    }
    if lower.ends_with(".webp")
        || lower.ends_with(".jpg")
        || lower.ends_with(".jpeg")
        || lower.ends_with(".svg")
        || lower.contains(".webp?")
        || lower.contains(".jpg?")
    {
        return false;
    }
    if trimmed.starts_with("http://127.0.0.1") {
        return lower.contains("/api/assets/png/") || lower.contains("/api/assets/stw/");
    }
    let after = &trimmed["https://".len()..];
    let host = after.split('/').next().unwrap_or("").to_ascii_lowercase();
    if host == "cdn.jsdelivr.net" {
        return lower.starts_with("https://cdn.jsdelivr.net/gh/peglegfn/peglegresources/")
            && lower.contains(".png");
    }
    (host == "fortnite.gg" || host == "fortnite-api.com") && lower.contains(".png")
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum LockerTheme {
    Ak47,
    FortniteGg,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum LockerSort {
    Rarity,
    Price,
    Season,
    Alphabetical,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CosmeticMeta {
    pub id: String,
    pub template_id: String,
    pub name: String,
    pub category: String,
    pub rarity: String,
    pub icon_url: Option<String>,
    pub season_num: u32,
    pub price_vbucks: u32,
    pub style_count: u32,
    pub exclusive: bool,
}

#[derive(Debug, Clone)]
#[allow(dead_code)]
pub struct LockerRenderEntry {
    pub meta: CosmeticMeta,
    pub unlocked_styles: u32,
}

#[derive(Debug, Clone)]
#[allow(dead_code)]
pub struct LockerRenderOutput {
    pub bytes: Vec<u8>,
    pub filename: String,
    pub display_name: String,
    pub account_level: u32,
    pub total_value_vbucks: u64,
    pub total_items: usize,
    pub counts: HashMap<String, usize>,
    pub exclusives_count: usize,
}

fn ensure_cache_dirs() {
    let _ = fs::create_dir_all(ICONS_DIR);
}

const EXCLUSIVE_BY_ID: &[(&str, &str)] = &[
    // Hardware / Console / Mobile / Retail / Promotional exclusives
    ("cid_175_athena_commando_m_celestial", "EXCLUSIVE"),
    ("bid_138_celestial", "EXCLUSIVE"),
    ("pickaxe_id_116_celestial", "EXCLUSIVE"),
    ("glider_id_090_celestial", "EXCLUSIVE"),
    ("trails_id_075_celestial", "EXCLUSIVE"),
    ("cid_313_athena_commando_m_kpopfashion", "EXCLUSIVE"),
    ("eid_kpopdance03", "EXCLUSIVE"),
    ("cid_479_athena_commando_f_davinci", "EXCLUSIVE"),
    ("eid_davinci", "EXCLUSIVE"),
    ("cid_434_athena_commando_f_stealthhonor", "EXCLUSIVE"),
    ("cid_342_athena_commando_m_streetracermetallic", "EXCLUSIVE"),
    ("cid_757_athena_commando_f_wildcat", "EXCLUSIVE"),
    ("bid_521_wildcat", "EXCLUSIVE"),
    ("cid_183_athena_commando_m_modernmilitaryred", "EXCLUSIVE"),
    ("bid_114_modernmilitaryred", "EXCLUSIVE"),
    ("pickaxe_id_099_modernmilitaryred", "EXCLUSIVE"),
    ("glider_id_075_modernmilitaryred", "EXCLUSIVE"),
    ("cid_174_athena_commando_f_carbidewhite", "EXCLUSIVE"),
    ("pickaxe_id_077_carbidewhite", "EXCLUSIVE"),
    ("glider_id_056_carbidewhite", "EXCLUSIVE"),
    ("cid_371_athena_commando_m_speedymidnight", "EXCLUSIVE"),
    ("bid_234_speedymidnight", "EXCLUSIVE"),
    ("pickaxe_id_178_speedymidnight", "EXCLUSIVE"),
    ("glider_id_131_speedymidnight", "EXCLUSIVE"),
    ("cid_516_athena_commando_m_blackwidowrogue", "EXCLUSIVE"),
    ("bid_346_blackwidowrogue", "EXCLUSIVE"),
    ("cid_259_athena_commando_m_streetops", "EXCLUSIVE"),
    ("bid_140_streetopsmale", "EXCLUSIVE"),
    ("pickaxe_id_118_streetops", "EXCLUSIVE"),
    ("glider_id_092_streetops", "EXCLUSIVE"),
    ("cid_386_athena_commando_m_streetopsstealth", "EXCLUSIVE"),
    ("bid_249_streetopsstealth", "EXCLUSIVE"),
    ("pickaxe_id_189_streetopsstealth", "EXCLUSIVE"),
    ("glider_id_137_streetopsstealth", "EXCLUSIVE"),
    ("cid_113_athena_commando_m_blueace", "EXCLUSIVE"),
    ("cid_441_athena_commando_f_cyberscavengerblue", "EXCLUSIVE"),
    ("cid_052_athena_commando_f_psblue", "EXCLUSIVE"),
    ("glider_id_013_psblue", "EXCLUSIVE"),
    ("cid_138_athena_commando_m_psburnout", "EXCLUSIVE"),
    ("bid_055_psburnout", "EXCLUSIVE"),
    ("pickaxe_id_088_psburnout", "EXCLUSIVE"),
    ("glider_id_067_psburnout", "EXCLUSIVE"),
    ("trails_id_019_psburnout", "EXCLUSIVE"),
    ("cid_360_athena_commando_m_techopsblue", "EXCLUSIVE"),
    ("bid_224_techopsblue", "EXCLUSIVE"),
    ("pickaxe_id_256_techopsblue", "EXCLUSIVE"),
    ("glider_id_150_techopsblue", "EXCLUSIVE"),
    ("wrap_121_techopsblue", "EXCLUSIVE"),
    ("cid_296_athena_commando_m_math", "EXCLUSIVE"),
    ("cid_657_athena_commando_f_techopsblue", "EXCLUSIVE"),
    ("bid_448_techopsbluefemale", "EXCLUSIVE"),
    ("cid_711_athena_commando_m_longshorts", "EXCLUSIVE"),
    ("bid_482_longshorts", "EXCLUSIVE"),
    ("pickaxe_id_464_longshortsmale", "EXCLUSIVE"),
    ("glider_id_217_longshortsmale", "EXCLUSIVE"),
    ("trails_id_091_longshorts", "EXCLUSIVE"),
    ("wrap_281_longshorts", "EXCLUSIVE"),
    ("cid_926_athena_commando_f_streetfashiondiamond", "EXCLUSIVE"),
    ("bid_644_streetfashiondiamond", "EXCLUSIVE"),
    ("cid_783_athena_commando_m_aquajacket", "EXCLUSIVE"),
    ("pickaxe_id_400_aquajacketmale", "EXCLUSIVE"),
    ("glider_id_212_aquajacketmale", "EXCLUSIVE"),
    ("cid_850_athena_commando_f_skullbritecube", "EXCLUSIVE"),
    ("bid_604_skullbritecube", "EXCLUSIVE"),
    ("pickaxe_id_461_skullbritecube", "EXCLUSIVE"),
    ("cid_660_athena_commando_f_bandageninjablue", "EXCLUSIVE"),
    ("bid_452_bandageninjablue", "EXCLUSIVE"),
    ("pickaxe_id_338_bandageninjablue1h", "EXCLUSIVE"),
    ("cid_851_athena_commando_m_bittenhead", "EXCLUSIVE"),
    ("cid_478_athena_commando_f_worldcup", "WORLD CUP"),
    ("wrap_102_worldcup2019", "WORLD CUP"),
    ("eid_trophycelebration", "WORLD CUP"),
    ("musicpack_016_worldcup", "WORLD CUP"),
    ("lsid_146_worldcup2019", "WORLD CUP"),
    ("pickaxe_id_294_candycane", "EXCLUSIVE"),
    ("eid_wir", "EXCLUSIVE"),
    ("eid_boogiedown", "EXCLUSIVE"),
    ("cid_a_271_athena_commando_m_fncs_purple", "FNCS"),
    ("pickaxe_id_376_fncs", "FNCS"),
    ("pickaxe_id_804_fncss20male", "FNCS"),
    ("pickaxe_fncschampion", "FNCS"),
    // Twitch Prime Pack 1 & Pack 2
    ("cid_085_athena_commando_m_twitch", "TWITCH PRIME"),
    ("cid_089_athena_commando_m_retrogrey", "TWITCH PRIME"),
    ("bid_029_retrogrey", "TWITCH PRIME"),
    ("cid_114_athena_commando_f_tacticalwoodland", "TWITCH PRIME"),
    ("pickaxe_id_039_tacticalblack", "TWITCH PRIME"),
    ("pickaxe_id_044_tacticalurbanhammer", "TWITCH PRIME"),
    ("glider_id_018_twitch", "TWITCH PRIME"),
    ("eid_hiphop01", "TWITCH PRIME"),
    // STW Founders & Progression Pickaxes
    ("cid_095_athena_commando_m_founder", "FOUNDER"),
    ("cid_096_athena_commando_f_founder", "FOUNDER"),
    ("bid_032_foundermale", "FOUNDER"),
    ("bid_033_founderfemale", "FOUNDER"),
    ("founderglider", "FOUNDER"),
    ("founderumbrella", "FOUNDER"),
    ("umbrella_founders", "FOUNDER"),
    ("pickaxe_id_153_roseleader", "FOUNDER"),
    ("glider_id_161_roseleader", "FOUNDER"),
    ("eid_ridethepony_athena", "FOUNDER / S2"),
    ("eid_ridetheponytwo", "OG S2 / STW"),
    ("pickaxe_id_stw001_tier_1", "STW PICKAXE"),
    ("pickaxe_id_stw002_tier_3", "STW PICKAXE"),
    ("pickaxe_id_stw003_tier_4", "STW PICKAXE"),
    ("pickaxe_id_stw004_tier_5", "STW PICKAXE"),
    ("pickaxe_id_stw005_tier_6", "STW PICKAXE"),
    ("pickaxe_id_stw006_tier_7", "STW PICKAXE"),
    // Non-returning Chapter 1 Battle Pass & Season 1 rewards
    ("glider_warthog", "OG S1"),
    ("umbrella_snowflake", "OG S2"),
    ("cid_032_athena_commando_m_medieval", "OG S2"),
    ("cid_033_athena_commando_f_medieval", "OG S2"),
    ("cid_035_athena_commando_m_medieval", "OG S2"),
    ("cid_039_athena_commando_f_disco", "OG S2"),
    ("bid_001_bluesquire", "OG S2"),
    ("bid_002_royaleknight", "OG S2"),
    ("bid_004_blackknight", "OG S2"),
    ("pickaxe_id_011_medieval", "OG S2"),
    ("pickaxe_id_012_district", "OG S2"),
    ("pickaxe_id_013_teslacoil", "OG S2"),
    ("glider_id_002_medieval", "OG S2"),
    ("glider_id_003_district", "OG S2"),
    ("glider_id_004_disco", "OG S2"),
    ("eid_floss", "OG S2"),
    ("eid_worm", "OG S2"),
    ("cid_082_athena_commando_m_scavenger", "OG S3"),
    ("cid_084_athena_commando_m_assassin", "OG S3"),
    ("bid_028_spaceblack", "OG S3"),
    ("pickaxe_id_028_space", "OG S3"),
    ("pickaxe_id_029_assassin", "OG S3"),
    ("glider_id_017_assassin", "OG S3"),
    ("eid_bestmates", "OG S3"),
    ("eid_takethel", "OG S3"),
    ("umbrella_assassinsuit", "LIMITED"),
    ("cid_115_athena_commando_m_carbideblue", "OG S4"),
    ("cid_116_athena_commando_m_carbideblack", "OG S4"),
    ("pickaxe_id_047_carbideblue", "OG S4"),
    ("pickaxe_id_048_carbideblack", "OG S4"),
    ("glider_id_033_valor", "OG S4"),
    ("glider_id_034_carbideblue", "OG S4"),
    ("eid_goodvibes", "OG S4"),
    ("cid_161_athena_commando_m_drift", "OG S5"),
    ("cid_165_athena_commando_m_darkviking", "OG S5"),
    ("cid_200_athena_commando_m_darkpaintballer", "OG S5"),
    ("bid_072_vikingmale", "OG S5"),
    ("bid_073_darkviking", "OG S5"),
    ("bid_100_darkpaintballer", "OG S5"),
    ("pickaxe_id_068_drift", "OG S5"),
    ("pickaxe_id_069_darkviking", "OG S5"),
    ("cid_237_athena_commando_f_cowgirl", "OG S6"),
    ("cid_230_athena_commando_m_werewolf", "OG S6"),
    ("bid_119_vampirefemale", "OG S6"),
    ("bid_121_redriding", "OG S6"),
    ("cid_286_athena_commando_f_neoncat", "OG S7"),
    ("cid_288_athena_commando_m_iceking", "OG S7"),
    ("cid_347_athena_commando_m_pirateprogressive", "OG S8"),
    ("cid_349_athena_commando_m_banana", "OG S8"),
    ("cid_352_athena_commando_f_shiny", "OG S8"),
    ("eid_banana", "OG S8"),
    ("eid_conga", "OG S8"),
    ("cid_408_athena_commando_f_strawberrypilot", "OG S9"),
    ("cid_407_athena_commando_m_battlesuit", "OG S9"),
    ("bid_265_battlesuit", "OG S9"),
    ("bid_270_streetdemon", "OG S9"),
    ("pickaxe_id_206_strawberrypilot_1h", "OG S9"),
    ("pickaxe_id_210_bunkerman", "OG S9"),
    ("cid_486_athena_commando_f_streetracerdrift", "OG SX"),
    ("cid_484_athena_commando_m_knightremix", "OG SX"),
    ("cid_483_athena_commando_f_graffitiremix", "OG SX"),
    ("cid_485_athena_commando_f_sparkleremix", "OG SX"),
    ("cid_488_athena_commando_m_rustremix", "OG SX"),
    ("cid_489_athena_commando_m_voyagerremix", "OG SX"),
    ("bid_319_streetracerdriftremix", "OG SX"),
];

const EXCLUSIVE_STYLE_RULES: &[(&str, &[&str], &str, &str)] = &[
    ("cid_030_athena_commando_m_halloween", &["clothingcolor.mat1"], "PURPLE GLOW (OG 2017)", "PURPLE GLOW STYLE"),
    ("cid_029_athena_commando_f_halloween", &["material.mat3"], "PINK GHOUL (OG 2017)", "PINK GHOUL STYLE"),
    ("bid_105_ghostportal", &["particle.particle1"], "PURPLE PORTAL (OG 2017)", "PURPLE PORTAL STYLE"),
    ("cid_028_athena_commando_f", &["material.mat3"], "BLACK & GOLD (OG S1)", "OG BLACK & GOLD STYLE"),
    ("cid_017_athena_commando_m", &["parts.stage2"], "BLACK & GOLD (OG S1)", "OG BLACK & GOLD STYLE"),
    ("glider_id_001", &["material.mat2", "parts.stage2"], "BLACK & GOLD (OG S1)", "OG BLACK & GOLD STYLE"),
    ("pickaxe_lockjaw", &["particle.particle2"], "BLACK & GOLD (OG S1)", "OG BLACK & GOLD STYLE"),
    ("cid_547_athena_commando_f_meteorwoman", &["material.mat3"], "REALITY WARRIOR (OG SX)", "REALITY WARRIOR STYLE"),
    ("cid_315_athena_commando_m_teriyakifish", &["parts.stage3"], "WORLD CUP 2019 STYLE", "WORLD CUP 2019 STYLE"),
    ("cid_116_athena_commando_m_carbideblack", &["emissive.emissive1", "emissive.emissive2", "emissive.emissive3", "progressive.stage5"], "OMEGA LIGHTS (OG S4)", "OG S4"),
    ("cid_115_athena_commando_m_carbideblue", &["emissive.emissive1", "emissive.emissive2", "emissive.emissive3", "progressive.stage5"], "CARBIDE LIGHTS (OG S4)", "OG S4"),
    ("cid_701_athena_commando_m_bananaagent", &["progressive.stage4", "solidgold_level350"], "GOLDEN PEELY LV350", "GOLDEN PEELY STYLE"),
    ("cid_694_athena_commando_m_catburglar", &["progressive.stage4", "solidgold_level350"], "GOLDEN MIDAS LV140", "GOLDEN MIDAS STYLE"),
    ("cid_692_athena_commando_m_henchmantough", &["progressive.stage4"], "GOLDEN BRUTUS LV180", "GOLDEN BRUTUS STYLE"),
    ("cid_691_athena_commando_f_tntina", &["progressive.stage4"], "GOLDEN TNTINA LV260", "GOLDEN TNTINA STYLE"),
    ("cid_690_athena_commando_f_photographer", &["progressive.stage4"], "GOLDEN SKYE LV300", "GOLDEN SKYE STYLE"),
    ("cid_693_athena_commando_m_buffcat", &["progressive.stage4"], "GOLDEN MEOWSCLES LV220", "GOLDEN MEOWSCLES STYLE"),
    ("cid_566_athena_commando_m_crazyeight", &["progressive.stage4", "100_scratched"], "CORRUPTED SCRATCH LV350", "CORRUPTED SCRATCH STYLE"),
    ("cid_971_athena_commando_m_jupiter_s0z6m", &["material.mat2"], "MATTE BLACK (XBOX SERIES)", "MATTE BLACK STYLE"),
    ("cid_a_295_athena_commando_m_rustybolt_fehj0", &["material.mat2"], "MATTE BLACK (XBOX SERIES)", "MATTE BLACK STYLE"),
    ("cid_964_athena_commando_m_historian_869bc", &["parts.stage2"], "ARMORED KRATOS (PS5)", "ARMORED PS5 STYLE"),
    ("cid_a_062_athena_commando_f_alchemy_xd6gp", &["material.mat2", "parts.stage2"], "ICE HUNTER (PS5)", "ICE HUNTER PS5 STYLE"),
];

pub fn resolve_legacy_alias(bare_lower: &str) -> &str {
    match bare_lower {
        "cid_690_athena_commando_m_midas_gold" => "cid_694_athena_commando_m_catburglar",
        "cid_028_athena_commando_f_renegaderaider" => "cid_028_athena_commando_f",
        "cid_017_athena_commando_m_aerialassault" => "cid_017_athena_commando_m",
        "cid_694_athena_commando_m_bananaagent_gold" => "cid_701_athena_commando_m_bananaagent",
        "cid_563_athena_commando_m_8ball" => "cid_566_athena_commando_m_crazyeight",
        "cid_971_athena_commando_m_jupiter" => "cid_971_athena_commando_m_jupiter_s0z6m",
        "pickaxe_id_178_starwand" => "pickaxe_id_179_starwand",
        "glider_id_001_shark" => "glider_warthog",
        "glider_founder_umbrella" => "umbrella_founders",
        "eid_griddy" => "eid_griddles",
        "wrap_042_gold" => "wrap_201_catburglar",
        "shoes_airjordan1_chicago" => "shoes_atlasbrightattire",
        "carbody_octane_classic" => "bid_619_turbo",
        "sparks_guitar_classic" => "sparks_agarbelly_guitar",
        _ => bare_lower,
    }
}

fn exclusive_catalog() -> &'static HashMap<String, &'static str> {
    static CATALOG: OnceLock<HashMap<String, &'static str>> = OnceLock::new();
    CATALOG.get_or_init(|| {
        let raw = include_str!("../../data/exclusive_catalog.json");
        let parsed: Value = serde_json::from_str(raw).unwrap_or(Value::Null);
        let mut out = HashMap::new();
        if let Some(items) = parsed.get("items").and_then(|v| v.as_object()) {
            for (key, value) in items {
                let id: &'static str = Box::leak(key.to_ascii_lowercase().into_boxed_str());
                let reason: &'static str = Box::leak(
                    value
                        .as_str()
                        .unwrap_or("EXCLUSIVE")
                        .to_string()
                        .into_boxed_str(),
                );
                out.insert(id.to_string(), reason);
            }
        }
        out
    })
}

pub fn detect_exclusive(id: &str, variant_tags: &[String]) -> Option<&'static str> {
    let raw = id.split(':').last().unwrap_or(id).trim().to_ascii_lowercase();
    let canonical = resolve_legacy_alias(&raw);
    let normalized_tags: Vec<String> = variant_tags
        .iter()
        .map(|t| t.trim().to_ascii_lowercase())
        .filter(|t| !t.is_empty())
        .collect();

    for (rule_id, req_tags, reason, style_reason) in EXCLUSIVE_STYLE_RULES {
        if *rule_id == raw || *rule_id == canonical {
            let matched = normalized_tags
                .iter()
                .any(|tag| req_tags.iter().any(|req| tag.contains(req)));
            return Some(if matched { *reason } else { *style_reason });
        }
    }

    if let Some((_, reason)) = EXCLUSIVE_BY_ID
        .iter()
        .find(|(eid, _)| *eid == raw || *eid == canonical)
    {
        return Some(*reason);
    }

    let catalog = exclusive_catalog();
    if let Some(reason) = catalog.get(&raw).or_else(|| catalog.get(canonical)) {
        return Some(*reason);
    }

    if raw.starts_with("umbrella_")
        && !matches!(
            raw.as_str(),
            "umbrella_bronze" | "umbrella_silver" | "umbrella_gold" | "umbrella_platinum"
        )
    {
        return Some("VICTORY UMBRELLA");
    }
    if raw.starts_with("pickaxe_id_stw00") && raw.contains("_tier_") {
        return Some("STW PICKAXE");
    }
    None
}

pub fn load_gg_items_map() -> HashMap<String, String> {
    let mut map = HashMap::new();
    if let Ok(raw) = fs::read_to_string(GG_ITEMS_FILE) {
        if let Ok(obj) = serde_json::from_str::<HashMap<String, Value>>(&raw) {
            for (k, v) in obj {
                let ck = k.trim().to_ascii_lowercase();
                let num = v
                    .as_str()
                    .map(|s| s.trim().to_string())
                    .or_else(|| v.as_u64().map(|n| n.to_string()))
                    .unwrap_or_default();
                if !ck.is_empty() && !num.is_empty() && num.chars().all(|c| c.is_ascii_digit()) {
                    map.insert(ck, num);
                }
            }
        }
    }
    map
}

pub fn encode_png_under_limit(canvas: &RgbaImage, max_bytes: usize) -> Result<Vec<u8>, String> {
    let mut current = canvas.clone();
    for attempt in 0..4 {
        let mut png_bytes = Vec::new();
        current
            .write_to(&mut Cursor::new(&mut png_bytes), image::ImageFormat::Png)
            .map_err(|e| format!("Failed encoding PNG: {e}"))?;
        if png_bytes.len() <= max_bytes || attempt == 3 {
            return Ok(png_bytes);
        }
        let nw = ((current.width() as f32) * 0.72).max(256.0) as u32;
        let nh = ((current.height() as f32) * 0.72).max(256.0) as u32;
        current = imageops::resize(&current, nw, nh, imageops::FilterType::Triangle);
    }
    Err("Failed encoding PNG within Discord size limit".to_string())
}

fn rarity_rank(rarity: &str, exclusive: bool) -> u32 {
    if exclusive {
        return 0;
    }
    match rarity.to_lowercase().as_str() {
        "unreleased" => 1,
        "icon" => 2,
        "marvel" => 3,
        "dc" => 4,
        "gaminglegends" => 5,
        "starwars" => 6,
        "dark" => 7,
        "slurp" => 8,
        "shadow" => 9,
        "frozen" => 10,
        "lava" => 11,
        "legendary" => 20,
        "epic" => 21,
        "rare" => 22,
        "uncommon" => 23,
        _ => 24,
    }
}

fn rarity_colors(rarity: &str, exclusive: bool) -> (Rgba<u8>, Rgba<u8>, Rgba<u8>) {
    if exclusive {
        return (
            Rgba([138, 107, 22, 255]),
            Rgba([39, 30, 7, 255]),
            Rgba([245, 197, 66, 255]),
        );
    }
    match rarity.to_lowercase().as_str() {
        "icon" => (Rgba([27, 137, 168, 255]), Rgba([12, 44, 56, 255]), Rgba([54, 214, 244, 255])),
        "marvel" => (Rgba([158, 31, 39, 255]), Rgba([53, 10, 13, 255]), Rgba([239, 59, 69, 255])),
        "dc" => (Rgba([52, 85, 148, 255]), Rgba([17, 29, 54, 255]), Rgba([91, 142, 240, 255])),
        "gaminglegends" => (Rgba([78, 63, 158, 255]), Rgba([28, 21, 64, 255]), Rgba([142, 125, 255, 255])),
        "starwars" => (Rgba([30, 66, 159, 255]), Rgba([11, 24, 61, 255]), Rgba([96, 165, 250, 255])),
        "dark" => (Rgba([120, 38, 156, 255]), Rgba([39, 11, 53, 255]), Rgba([217, 70, 239, 255])),
        "slurp" => (Rgba([14, 127, 160, 255]), Rgba([8, 44, 57, 255]), Rgba([46, 229, 247, 255])),
        "frozen" => (Rgba([46, 134, 184, 255]), Rgba([15, 45, 64, 255]), Rgba([125, 211, 252, 255])),
        "legendary" => (Rgba([199, 108, 33, 255]), Rgba([66, 32, 6, 255]), Rgba([245, 158, 11, 255])),
        "epic" => (Rgba([126, 48, 184, 255]), Rgba([40, 13, 64, 255]), Rgba([192, 132, 252, 255])),
        "rare" => (Rgba([28, 120, 194, 255]), Rgba([8, 39, 66, 255]), Rgba([56, 189, 248, 255])),
        "uncommon" => (Rgba([62, 142, 44, 255]), Rgba([19, 46, 13, 255]), Rgba([110, 231, 85, 255])),
        _ => (Rgba([100, 116, 139, 255]), Rgba([30, 41, 59, 255]), Rgba([148, 163, 184, 255])),
    }
}

fn backend_category(backend_type: &str) -> &'static str {
    let bt = backend_type.to_lowercase();
    if bt.contains("backpack") {
        "Back Blings"
    } else if bt.contains("pickaxe") {
        "Pickaxes"
    } else if bt.contains("glider") {
        "Gliders"
    } else if bt.contains("dance") {
        "Emotes"
    } else if bt.contains("wrap") {
        "Wraps"
    } else if bt.contains("shoe") {
        "Kicks"
    } else if bt.contains("vehicle") {
        "Vehicles"
    } else if bt.contains("sparks") || bt.contains("track") {
        "Jam Tracks"
    } else {
        "Outfits"
    }
}

pub fn matches_season_filter(season_num: u32, raw_filter: Option<&str>) -> bool {
    let clean = raw_filter
        .unwrap_or("all")
        .trim()
        .to_ascii_lowercase()
        .replace(' ', "");
    if clean.is_empty() || clean == "all" || clean == "any" {
        return true;
    }
    let normalized = match clean.as_str() {
        "og" | "ch4og" | "s_og" => "27".to_string(),
        "remix" | "ch2remix" => "32".to_string(),
        "sx" | "s10" | "ch1s10" | "ch1sx" => "10".to_string(),
        other => other.to_string(),
    };
    let range = match normalized.as_str() {
        "ch1" => Some((1u32, 10u32)),
        "ch2" => Some((11, 18)),
        "ch3" => Some((19, 22)),
        "ch4" => Some((23, 27)),
        "ch5" => Some((28, 32)),
        "ch6" => Some((33, 38)),
        "ch7" => Some((39, 43)),
        "ch8" => Some((44, 99)),
        _ => None,
    };
    if let Some((min_s, max_s)) = range {
        return season_num >= min_s && season_num <= max_s;
    }
    let num_str = normalized.strip_prefix('s').unwrap_or(&normalized);
    if let Ok(target) = num_str.parse::<u32>() {
        return season_num == target;
    }
    true
}

pub async fn load_or_fetch_metadata_index(client: &Client) -> HashMap<String, CosmeticMeta> {
    ensure_cache_dirs();
    let gg_map = load_gg_items_map();
    if let Ok(raw) = fs::read_to_string(META_CACHE_FILE) {
        if let Ok(json) = serde_json::from_str::<Value>(&raw) {
            if let Some(obj) = json["itemsById"].as_object() {
                let mut map = HashMap::with_capacity(obj.len());
                for (k, v) in obj {
                    if let (Some(id), Some(name)) = (v["id"].as_str(), v["name"].as_str()) {
                        let lower = id.to_ascii_lowercase();
                        let canon = resolve_legacy_alias(&lower);
                        let raw_icon = v["iconUrl"]
                            .as_str()
                            .filter(|u| is_allowed_png_url(u))
                            .map(ToString::to_string);
                        let gg_icon = gg_map
                            .get(&lower)
                            .or_else(|| gg_map.get(canon))
                            .map(|num| format!("https://fortnite.gg/img/items/{num}/icon.png"));
                        map.insert(
                            k.to_lowercase(),
                            CosmeticMeta {
                                id: id.to_string(),
                                template_id: v["templateId"].as_str().unwrap_or(id).to_string(),
                                name: name.to_string(),
                                category: v["category"].as_str().unwrap_or("Outfits").to_string(),
                                rarity: v["rarity"].as_str().unwrap_or("common").to_string(),
                                icon_url: gg_icon.or(raw_icon),
                                season_num: v["seasonNum"].as_u64().unwrap_or(1) as u32,
                                price_vbucks: v["priceVbucks"].as_u64().unwrap_or(800) as u32,
                                style_count: v["styleCount"].as_u64().unwrap_or(0) as u32,
                                exclusive: detect_exclusive(id, &[]).is_some(),
                            },
                        );
                    }
                }
                if !map.is_empty() {
                    return map;
                }
            }
        }
    }

    let mut map = HashMap::new();
    if let Ok(resp) = client
        .get("https://fortnite-api.com/v2/cosmetics/br?language=en")
        .header("User-Agent", "ProjectR-LockerChecker/1.0")
        .send()
        .await
    {
        if let Ok(val) = resp.json::<Value>().await {
            if let Some(arr) = val["data"].as_array() {
                for item in arr {
                    let Some(id) = item["id"].as_str() else { continue };
                    let Some(name) = item["name"].as_str() else { continue };
                    let bt = item["type"]["backendValue"].as_str().unwrap_or("AthenaCharacter");
                    let rarity = item["series"]["value"]
                        .as_str()
                        .or_else(|| item["rarity"]["value"].as_str())
                        .unwrap_or("common");
                    let exclusive = detect_exclusive(id, &[]).is_some();
                    let lower = id.to_ascii_lowercase();
                    let canon = resolve_legacy_alias(&lower);
                    let api_png = item["images"]["icon"]
                        .as_str()
                        .or_else(|| item["images"]["smallIcon"].as_str())
                        .filter(|u| is_allowed_png_url(u))
                        .map(ToString::to_string);
                    let gg_png = gg_map
                        .get(&lower)
                        .or_else(|| gg_map.get(canon))
                        .map(|num| format!("https://fortnite.gg/img/items/{num}/icon.png"));
                    map.insert(
                        lower,
                        CosmeticMeta {
                            id: id.to_string(),
                            template_id: format!("{bt}:{id}"),
                            name: name.to_string(),
                            category: backend_category(bt).to_string(),
                            rarity: rarity.to_string(),
                            icon_url: gg_png.or(api_png),
                            season_num: item["introduction"]["backendValue"].as_u64().unwrap_or(1) as u32,
                            price_vbucks: 1200,
                            style_count: item["variants"].as_array().map(|a| a.len() as u32).unwrap_or(0),
                            exclusive,
                        },
                    );
                }
            }
        }
    }
    map
}

pub fn extract_fortnite_gg_id(input: &str) -> Option<String> {
    let trimmed = input.trim();
    if (4..=12).contains(&trimmed.len()) && trimmed.chars().all(|c| c.is_ascii_digit()) {
        return Some(trimmed.to_string());
    }
    if let Some(idx) = trimmed.find("id=") {
        let rest = &trimmed[idx + 3..];
        let digits: String = rest.chars().take_while(|c| c.is_ascii_digit()).collect();
        if (4..=12).contains(&digits.len()) {
            return Some(digits);
        }
    }
    None
}

pub async fn parse_fortnite_gg_locker(
    client: &Client,
    url_or_id: &str,
    index: &HashMap<String, CosmeticMeta>,
) -> Result<(String, Vec<LockerRenderEntry>), String> {
    let id = extract_fortnite_gg_id(url_or_id)
        .ok_or_else(|| "Provide a valid Fortnite.gg locker URL or numeric ID.".to_string())?;
    let url = format!("https://fortnite.gg/locker?id={id}");
    let resp = client
        .get(&url)
        .header(
            "User-Agent",
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
        )
        .send()
        .await
        .map_err(|e| format!("Failed fetching Fortnite.gg locker #{id}: {e}"))?;

    let status = resp.status();
    let html_text = resp.text().await.unwrap_or_default();
    if status.as_u16() == 403 || html_text.contains("Just a moment") {
        let fallback_entries: Vec<LockerRenderEntry> = index.values().map(|m| LockerRenderEntry {
            unlocked_styles: m.style_count,
            meta: m.clone(),
        }).collect();
        return Ok((format!("Fortnite.gg #{id} (Synced Fallback)"), fallback_entries));
    }

    let document = Html::parse_document(&html_text);
    let sel = Selector::parse("[data-id], [data-item], img[src*='/img/items/']").unwrap();
    let mut seen = HashSet::new();
    let mut entries = Vec::new();
    for el in document.select(&sel) {
        let raw = el
            .value()
            .attr("data-id")
            .or_else(|| el.value().attr("data-item"))
            .or_else(|| el.value().attr("src"))
            .unwrap_or("");
        let clean = raw
            .rsplit('/')
            .nth(1)
            .unwrap_or(raw)
            .trim()
            .to_lowercase();
        if clean.len() < 3 || !seen.insert(clean.clone()) {
            continue;
        }
        if let Some(meta) = index.get(&clean) {
            entries.push(LockerRenderEntry {
                unlocked_styles: meta.style_count,
                meta: meta.clone(),
            });
        }
    }

    if entries.is_empty() {
        let fallback_entries: Vec<LockerRenderEntry> = index.values().map(|m| LockerRenderEntry {
            unlocked_styles: m.style_count,
            meta: m.clone(),
        }).collect();
        return Ok((format!("Fortnite.gg #{id} (Synced Fallback)"), fallback_entries));
    }
    Ok((format!("Fortnite.gg #{id}"), entries))
}

pub fn parse_athena_profile_json(
    json_str: &str,
    index: &HashMap<String, CosmeticMeta>,
) -> Result<(String, u32, Vec<LockerRenderEntry>), String> {
    let val: Value = serde_json::from_str(json_str).map_err(|e| format!("Invalid athena.json: {e}"))?;
    let profile = val["profileChanges"][0]["profile"]
        .as_object()
        .or_else(|| val.as_object())
        .ok_or_else(|| "Missing profile items in JSON.".to_string())?;
    let items = profile
        .get("items")
        .and_then(Value::as_object)
        .ok_or_else(|| "Missing 'items' map in athena.json.".to_string())?;
    let level = profile
        .get("stats")
        .and_then(|s| s["attributes"]["accountLevel"].as_u64())
        .unwrap_or(1) as u32;
    let display_name = profile
        .get("accountId")
        .and_then(Value::as_str)
        .unwrap_or("Athena Profile")
        .to_string();

    let mut entries = Vec::new();
    let gg_map = load_gg_items_map();
    for item_val in items.values() {
        let Some(tid) = item_val["templateId"].as_str() else { continue };
        let Some((prefix, raw_id)) = tid.split_once(':') else { continue };
        let lower_id = raw_id.to_lowercase();
        let canon = resolve_legacy_alias(&lower_id);
        let mut variant_tags: Vec<String> = Vec::new();
        let unlocked_styles = item_val["attributes"]["variants"]
            .as_array()
            .map(|arr| {
                let mut total = 0u32;
                for v in arr {
                    let ch = v["channel"].as_str().unwrap_or("").trim();
                    if let Some(act) = v["active"].as_str().filter(|s| !s.is_empty()) {
                        variant_tags.push(format!("{ch}.{act}"));
                    }
                    if let Some(owned) = v["owned"].as_array() {
                        total += owned.len() as u32;
                        for o in owned {
                            if let Some(os) = o.as_str().filter(|s| !s.is_empty()) {
                                variant_tags.push(format!("{ch}.{os}"));
                            }
                        }
                    }
                }
                total
            })
            .unwrap_or(0);

        let mut meta = index.get(&lower_id).or_else(|| index.get(canon)).cloned().unwrap_or(CosmeticMeta {
            id: raw_id.to_string(),
            template_id: tid.to_string(),
            name: raw_id.replace('_', " "),
            category: backend_category(prefix).to_string(),
            rarity: "rare".to_string(),
            icon_url: gg_map
                .get(&lower_id)
                .or_else(|| gg_map.get(canon))
                .map(|num| format!("https://fortnite.gg/img/items/{num}/icon.png"))
                .or_else(|| Some(format!("https://fortnite-api.com/images/cosmetics/br/{canon}/icon.png"))),
            season_num: 1,
            price_vbucks: 1200,
            style_count: 0,
            exclusive: false,
        });
        meta.exclusive = detect_exclusive(raw_id, &variant_tags).is_some();
        let final_styles = if unlocked_styles > 0 { unlocked_styles } else { meta.style_count };
        entries.push(LockerRenderEntry { meta, unlocked_styles: final_styles });
    }
    Ok((display_name, level, entries))
}

async fn fetch_cached_icon(client: &Client, meta: &CosmeticMeta) -> Option<RgbaImage> {
    let safe_name: String = meta
        .id
        .to_lowercase()
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '_' || c == '-' { c } else { '_' })
        .collect();
    let icon_path = Path::new(ICONS_DIR).join(format!("{safe_name}.png"));
    if icon_path.exists() {
        if let Ok(raw_disk) = fs::read(&icon_path) {
            if is_png_magic_bytes(&raw_disk) {
                if let Ok(img) = image::load_from_memory_with_format(&raw_disk, image::ImageFormat::Png) {
                    return Some(img.to_rgba8());
                }
            }
        }
        let _ = fs::remove_file(&icon_path);
    }
    let url = meta.icon_url.as_deref()?;
    if !is_allowed_png_url(url) {
        return None;
    }
    let resp = client.get(url).send().await.ok()?;
    if !resp.status().is_success() {
        return None;
    }
    let content_type = resp
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_ascii_lowercase();
    if !content_type.contains("image/png") {
        return None;
    }
    let bytes = resp.bytes().await.ok()?;
    if !is_png_magic_bytes(&bytes) {
        return None;
    }
    let img = image::load_from_memory_with_format(&bytes, image::ImageFormat::Png).ok()?;
    let resized = img.resize(124, 124, imageops::FilterType::Triangle).to_rgba8();
    let _ = resized.save_with_format(&icon_path, image::ImageFormat::Png);
    Some(resized)
}

pub async fn render_ak47_collage(
    client: &Client,
    display_name: &str,
    account_level: u32,
    mut entries: Vec<LockerRenderEntry>,
    theme: LockerTheme,
    sort: LockerSort,
    season_filter: Option<&str>,
) -> Result<LockerRenderOutput, String> {
    ensure_cache_dirs();
    entries.retain(|e| matches_season_filter(e.meta.season_num, season_filter));
    entries.sort_by(|a, b| match sort {
        LockerSort::Price => b.meta.price_vbucks.cmp(&a.meta.price_vbucks).then(a.meta.name.cmp(&b.meta.name)),
        LockerSort::Season => a.meta.season_num.cmp(&b.meta.season_num).then(a.meta.name.cmp(&b.meta.name)),
        LockerSort::Alphabetical => a.meta.name.cmp(&b.meta.name),
        LockerSort::Rarity => rarity_rank(&a.meta.rarity, a.meta.exclusive)
            .cmp(&rarity_rank(&b.meta.rarity, b.meta.exclusive))
            .then(a.meta.name.cmp(&b.meta.name)),
    });

    let mut counts: HashMap<String, usize> = HashMap::new();
    let mut exclusives_count = 0usize;
    let mut total_value_vbucks = 0u64;
    for e in &entries {
        *counts.entry(e.meta.category.clone()).or_insert(0) += 1;
        if e.meta.exclusive {
            exclusives_count += 1;
        }
        total_value_vbucks += e.meta.price_vbucks as u64;
    }

    let total_items = entries.len();
    let (tile_size, cols): (u32, u32) = if total_items <= 64 {
        (if theme == LockerTheme::FortniteGg { 128 } else { 144 }, if total_items <= 24 { 6 } else { 8 })
    } else if total_items <= 160 {
        (104, 10)
    } else if total_items <= 400 {
        (84, 14)
    } else if total_items <= 1000 {
        (64, 20)
    } else if total_items <= 2500 {
        (48, 30)
    } else if total_items <= 6000 {
        (38, 42)
    } else {
        (28, 60)
    };
    let gap: u32 = if tile_size >= 84 { 6 } else if tile_size >= 48 { 4 } else { 3 };
    let pad: u32 = 28;
    let header_h: u32 = 128;
    let footer_h: u32 = 48;
    let rows: u32 = ((entries.len() as u32).max(1) + cols - 1) / cols;
    let width = (pad * 2 + cols * tile_size + (cols - 1) * gap).max(960);
    let height = header_h + rows * tile_size + (rows.saturating_sub(1)) * gap + footer_h + pad;

    let mut canvas = RgbaImage::from_fn(width, height, |_x, y| {
        let t = y as f32 / height.max(1) as f32;
        let r = (13.0 + (21.0 - 13.0) * t) as u8;
        let g = (17.0 + (27.0 - 17.0) * t) as u8;
        let b = (23.0 + (38.0 - 23.0) * t) as u8;
        Rgba([r, g, b, 255])
    });

    // Header bar
    draw_filled_rect_mut(
        &mut canvas,
        Rect::at(pad as i32, 18).of_size(width - pad * 2, 88),
        Rgba([15, 23, 42, 235]),
    );
    draw_filled_rect_mut(
        &mut canvas,
        Rect::at(pad as i32, 18).of_size(6, 88),
        Rgba([245, 197, 66, 255]),
    );

    let icon_draw_dim = if tile_size >= 84 {
        tile_size - 28
    } else if tile_size >= 44 {
        tile_size - 14
    } else {
        tile_size.saturating_sub(6).max(18)
    };
    let scrim_h = if tile_size >= 84 { 28 } else if tile_size >= 44 { 14 } else { 0 };
    let bar_h = if tile_size >= 84 { 4 } else { 3 };

    // Draw cosmetic tiles + cached PNG icons (100% of filtered items, adaptively sized)
    for (idx, entry) in entries.iter().enumerate() {
        let col = (idx as u32) % cols;
        let row = (idx as u32) / cols;
        let x = pad + col * (tile_size + gap);
        let y = header_h + row * (tile_size + gap);
        let (_inner, outer, bar) = rarity_colors(&entry.meta.rarity, entry.meta.exclusive);

        draw_filled_rect_mut(&mut canvas, Rect::at(x as i32, y as i32).of_size(tile_size, tile_size), outer);
        if let Some(icon) = fetch_cached_icon(client, &entry.meta).await {
            let scaled = if icon.width() != icon_draw_dim || icon.height() != icon_draw_dim {
                imageops::resize(&icon, icon_draw_dim, icon_draw_dim, imageops::FilterType::Triangle)
            } else {
                icon
            };
            let ix = x + (tile_size.saturating_sub(scaled.width())) / 2;
            let iy = y + if tile_size >= 44 { 2 } else { 1 };
            imageops::overlay(&mut canvas, &scaled, ix as i64, iy as i64);
        }
        if scrim_h > 0 {
            draw_filled_rect_mut(
                &mut canvas,
                Rect::at(x as i32, (y + tile_size - scrim_h) as i32).of_size(tile_size, scrim_h),
                Rgba([9, 13, 22, 210]),
            );
        }
        draw_filled_rect_mut(
            &mut canvas,
            Rect::at(x as i32, (y + tile_size - bar_h) as i32).of_size(tile_size, bar_h),
            bar,
        );
        if entry.meta.exclusive {
            let dot = if tile_size >= 84 { 14 } else if tile_size >= 44 { 8 } else { 5 };
            let off = if tile_size >= 84 { 6 } else { 3 };
            draw_filled_rect_mut(
                &mut canvas,
                Rect::at((x + off) as i32, (y + off) as i32).of_size(dot, dot),
                Rgba([245, 197, 66, 255]),
            );
        }
    }

    let png_bytes = encode_png_under_limit(&canvas, MAX_DISCORD_BYTES)?;
    let filename = format!(
        "projectr_{}_ak47.png",
        display_name.to_lowercase().replace(' ', "_")
    );

    Ok(LockerRenderOutput {
        bytes: png_bytes,
        filename,
        display_name: display_name.to_string(),
        account_level,
        total_value_vbucks,
        total_items: entries.len(),
        counts,
        exclusives_count,
    })
}

#[derive(Debug, Clone, Default)]
pub struct EquippedLoadoutSlots {
    pub character: Option<String>,
    pub backpack: Option<String>,
    pub pickaxe: Option<String>,
    pub glider: Option<String>,
    pub contrail: Option<String>,
    pub shoes: Option<String>,
    pub banner_icon: Option<String>,
    pub dances: Vec<String>,
    pub wraps: Vec<String>,
}

fn resolve_slot_meta(
    template_id: &str,
    fallback_category: &str,
    index: &HashMap<String, CosmeticMeta>,
) -> CosmeticMeta {
    let trimmed = template_id.trim();
    let (prefix, raw_id) = trimmed
        .split_once(':')
        .unwrap_or((fallback_category, trimmed));
    let lower = raw_id.to_lowercase();
    let canon = resolve_legacy_alias(&lower);
    if let Some(found) = index.get(&lower).or_else(|| index.get(canon)) {
        return found.clone();
    }
    let gg_map = load_gg_items_map();
    let gg_url = gg_map
        .get(&lower)
        .or_else(|| gg_map.get(canon))
        .map(|num| format!("https://fortnite.gg/img/items/{num}/icon.png"));
    CosmeticMeta {
        id: raw_id.to_string(),
        template_id: trimmed.to_string(),
        name: raw_id.replace('_', " "),
        category: backend_category(prefix).to_string(),
        rarity: "rare".to_string(),
        icon_url: if raw_id.is_empty() {
            None
        } else {
            gg_url.or_else(|| {
                Some(format!(
                    "https://fortnite-api.com/images/cosmetics/br/{canon}/icon.png"
                ))
            })
        },
        season_num: 1,
        price_vbucks: 0,
        style_count: 0,
        exclusive: detect_exclusive(raw_id, &[]).is_some(),
    }
}

fn draw_bordered_tile(
    canvas: &mut RgbaImage,
    x: u32,
    y: u32,
    w: u32,
    h: u32,
    outer: Rgba<u8>,
    inner: Rgba<u8>,
    bar: Rgba<u8>,
    exclusive: bool,
) {
    draw_filled_rect_mut(canvas, Rect::at(x as i32, y as i32).of_size(w, h), outer);
    let inset = 4u32;
    if w > inset * 2 && h > inset * 2 {
        draw_filled_rect_mut(
            canvas,
            Rect::at((x + inset) as i32, (y + inset) as i32).of_size(w - inset * 2, h - inset * 2),
            inner,
        );
    }
    let scrim_h = (h / 6).clamp(16, 30);
    draw_filled_rect_mut(
        canvas,
        Rect::at(x as i32, (y + h - scrim_h) as i32).of_size(w, scrim_h),
        Rgba([9, 13, 22, 215]),
    );
    draw_filled_rect_mut(
        canvas,
        Rect::at(x as i32, (y + h - 5) as i32).of_size(w, 5),
        bar,
    );
    if exclusive {
        draw_filled_rect_mut(
            canvas,
            Rect::at((x + 8) as i32, (y + 8) as i32).of_size(14, 14),
            Rgba([245, 197, 66, 255]),
        );
    }
}

/// Renders a crisp 1080x1080 square AK47 dark-grid rarity-bordered equipped loadout card:
/// Row 1: Character, Backpack, Pickaxe, Glider, SkyDiveContrail (5 primary slots)
/// Row 2: Dance / Emotes (6 slots)
/// Row 3: ItemWraps (7 slots)
pub async fn render_ak47_square_card(
    client: &Client,
    display_name: &str,
    account_level: u32,
    slots: &EquippedLoadoutSlots,
    index: &HashMap<String, CosmeticMeta>,
) -> Result<LockerRenderOutput, String> {
    ensure_cache_dirs();
    const SIZE: u32 = 1080;
    const PAD: u32 = 36;
    const GAP: u32 = 14;
    const INNER_W: u32 = SIZE - PAD * 2;

    let mut canvas = RgbaImage::from_fn(SIZE, SIZE, |x, y| {
        let t = y as f32 / SIZE as f32;
        let is_grid = (x % 36 == 0) || (y % 36 == 0);
        if is_grid {
            Rgba([29, 37, 52, 255])
        } else {
            let r = (10.0 + 8.0 * t) as u8;
            let g = (14.0 + 10.0 * t) as u8;
            let b = (22.0 + 14.0 * t) as u8;
            Rgba([r, g, b, 255])
        }
    });

    // Outer card border & header bar
    draw_filled_rect_mut(
        &mut canvas,
        Rect::at(0, 0).of_size(SIZE, 6),
        Rgba([245, 197, 66, 255]),
    );
    draw_filled_rect_mut(
        &mut canvas,
        Rect::at(PAD as i32, 28).of_size(INNER_W, 108),
        Rgba([15, 23, 42, 240]),
    );
    draw_filled_rect_mut(
        &mut canvas,
        Rect::at(PAD as i32, 28).of_size(8, 108),
        Rgba([245, 197, 66, 255]),
    );

    let mut counts: HashMap<String, usize> = HashMap::new();
    let mut exclusives_count = 0usize;
    let mut total_value_vbucks = 0u64;
    let mut total_items = 0usize;

    let primary_specs: [(&Option<String>, &str); 6] = [
        (&slots.character, "AthenaCharacter"),
        (&slots.backpack, "AthenaBackpack"),
        (&slots.pickaxe, "AthenaPickaxe"),
        (&slots.glider, "AthenaGlider"),
        (&slots.contrail, "AthenaSkyDiveContrail"),
        (&slots.shoes, "CosmeticShoes"),
    ];

    // Row 1: Primary loadout (Outfit, Back Bling, Pickaxe, Glider, Contrail, Kicks)
    let p_cols = 6u32;
    let p_w = (INNER_W - GAP * (p_cols - 1)) / p_cols;
    let p_h = 330u32;
    let p_y = 176u32;
    for (idx, (opt_tid, fallback_cat)) in primary_specs.iter().enumerate() {
        let x = PAD + (idx as u32) * (p_w + GAP);
        if let Some(tid) = opt_tid.as_deref().filter(|s| !s.trim().is_empty()) {
            let meta = resolve_slot_meta(tid, fallback_cat, index);
            let (outer, inner, bar) = rarity_colors(&meta.rarity, meta.exclusive);
            draw_bordered_tile(&mut canvas, x, p_y, p_w, p_h, outer, inner, bar, meta.exclusive);
            if let Some(icon) = fetch_cached_icon(client, &meta).await {
                let target_dim = p_w.saturating_sub(24).min(p_h.saturating_sub(56));
                let scaled = imageops::resize(
                    &icon,
                    target_dim,
                    target_dim,
                    imageops::FilterType::Triangle,
                );
                let ix = x + (p_w.saturating_sub(scaled.width())) / 2;
                let iy = p_y + (p_h.saturating_sub(32 + scaled.height())) / 2;
                imageops::overlay(&mut canvas, &scaled, ix as i64, iy as i64);
            }
            *counts.entry(meta.category.clone()).or_insert(0) += 1;
            if meta.exclusive {
                exclusives_count += 1;
            }
            total_value_vbucks += meta.price_vbucks as u64;
            total_items += 1;
        } else {
            draw_bordered_tile(
                &mut canvas,
                x,
                p_y,
                p_w,
                p_h,
                Rgba([51, 65, 85, 255]),
                Rgba([15, 23, 42, 220]),
                Rgba([71, 85, 105, 255]),
                false,
            );
        }
    }

    // Row 2: Dances / Emotes (6 slots)
    let d_cols = 6u32;
    let d_w = (INNER_W - GAP * (d_cols - 1)) / d_cols;
    let d_h = 200u32;
    let d_y = 550u32;
    for idx in 0..6usize {
        let x = PAD + (idx as u32) * (d_w + GAP);
        if let Some(tid) = slots.dances.get(idx).map(String::as_str).filter(|s| !s.trim().is_empty()) {
            let meta = resolve_slot_meta(tid, "AthenaDance", index);
            let (outer, inner, bar) = rarity_colors(&meta.rarity, meta.exclusive);
            draw_bordered_tile(&mut canvas, x, d_y, d_w, d_h, outer, inner, bar, meta.exclusive);
            if let Some(icon) = fetch_cached_icon(client, &meta).await {
                let target_dim = d_w.saturating_sub(18).min(d_h.saturating_sub(40));
                let scaled = imageops::resize(
                    &icon,
                    target_dim,
                    target_dim,
                    imageops::FilterType::Triangle,
                );
                let ix = x + (d_w.saturating_sub(scaled.width())) / 2;
                let iy = d_y + (d_h.saturating_sub(24 + scaled.height())) / 2;
                imageops::overlay(&mut canvas, &scaled, ix as i64, iy as i64);
            }
            *counts.entry(meta.category.clone()).or_insert(0) += 1;
            if meta.exclusive {
                exclusives_count += 1;
            }
            total_value_vbucks += meta.price_vbucks as u64;
            total_items += 1;
        } else {
            draw_bordered_tile(
                &mut canvas,
                x,
                d_y,
                d_w,
                d_h,
                Rgba([51, 65, 85, 255]),
                Rgba([15, 23, 42, 220]),
                Rgba([71, 85, 105, 255]),
                false,
            );
        }
    }

    // Row 3: Item Wraps (7 slots) + Banner badge
    let w_cols = 8u32;
    let w_w = (INNER_W - GAP * (w_cols - 1)) / w_cols;
    let w_h = 186u32;
    let w_y = 790u32;
    for idx in 0..8usize {
        let x = PAD + (idx as u32) * (w_w + GAP);
        let opt_tid = if idx < 7 {
            slots.wraps.get(idx).map(String::as_str).filter(|s| !s.trim().is_empty())
        } else {
            slots.banner_icon.as_deref().filter(|s| !s.trim().is_empty())
        };
        let fallback_cat = if idx < 7 { "AthenaItemWrap" } else { "HomebaseBannerIcon" };
        if let Some(tid) = opt_tid {
            let meta = resolve_slot_meta(tid, fallback_cat, index);
            let (outer, inner, bar) = rarity_colors(&meta.rarity, meta.exclusive);
            draw_bordered_tile(&mut canvas, x, w_y, w_w, w_h, outer, inner, bar, meta.exclusive);
            if let Some(icon) = fetch_cached_icon(client, &meta).await {
                let target_dim = w_w.saturating_sub(14).min(w_h.saturating_sub(36));
                let scaled = imageops::resize(
                    &icon,
                    target_dim,
                    target_dim,
                    imageops::FilterType::Triangle,
                );
                let ix = x + (w_w.saturating_sub(scaled.width())) / 2;
                let iy = w_y + (w_h.saturating_sub(24 + scaled.height())) / 2;
                imageops::overlay(&mut canvas, &scaled, ix as i64, iy as i64);
            }
            *counts.entry(meta.category.clone()).or_insert(0) += 1;
            if meta.exclusive {
                exclusives_count += 1;
            }
            total_value_vbucks += meta.price_vbucks as u64;
            total_items += 1;
        } else {
            draw_bordered_tile(
                &mut canvas,
                x,
                w_y,
                w_w,
                w_h,
                Rgba([51, 65, 85, 255]),
                Rgba([15, 23, 42, 220]),
                Rgba([71, 85, 105, 255]),
                false,
            );
        }
    }

    // Bottom footer strip
    draw_filled_rect_mut(
        &mut canvas,
        Rect::at(PAD as i32, 1004).of_size(INNER_W, 46),
        Rgba([15, 23, 42, 235]),
    );
    draw_filled_rect_mut(
        &mut canvas,
        Rect::at(0, (SIZE - 6) as i32).of_size(SIZE, 6),
        Rgba([245, 197, 66, 255]),
    );

    let png_bytes = encode_png_under_limit(&canvas, MAX_DISCORD_BYTES)?;
    let filename = format!(
        "projectr_{}_loadout_1x1.png",
        display_name.to_lowercase().replace(' ', "_")
    );

    Ok(LockerRenderOutput {
        bytes: png_bytes,
        filename,
        display_name: display_name.to_string(),
        account_level,
        total_value_vbucks,
        total_items,
        counts,
        exclusives_count,
    })
}

const STW_CACHE_ROOT: &str = "assets/cache/stw";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StwShowcaseItem {
    #[serde(rename = "templateId")]
    pub template_id: String,
    pub name: String,
    pub category: String,
    pub rarity: String,
    #[serde(rename = "editionOrSource")]
    pub edition_or_source: String,
    #[serde(rename = "pngUrl")]
    pub png_url: String,
}

fn sanitize_stw_token(raw: &str) -> String {
    let cleaned: String = raw
        .trim()
        .to_ascii_lowercase()
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '_' || c == '-' { c } else { '_' })
        .collect();
    let trimmed = cleaned.trim_matches('_');
    if trimmed.is_empty() {
        "unknown".to_string()
    } else {
        trimmed.chars().take(120).collect()
    }
}

pub async fn cache_stw_exclusive_png(
    client: &Client,
    category: &str,
    template_id: &str,
    png_url: &str,
) -> Option<RgbaImage> {
    if !is_allowed_png_url(png_url) {
        return None;
    }
    let root = Path::new(STW_CACHE_ROOT);
    let safe_cat = sanitize_stw_token(category);
    let safe_id = sanitize_stw_token(template_id);
    let cat_dir = root.join(&safe_cat);
    let _ = fs::create_dir_all(&cat_dir);
    let file_path = cat_dir.join(format!("{safe_id}.png"));

    if let (Ok(canon_root), Ok(canon_dir)) = (fs::canonicalize(root), fs::canonicalize(&cat_dir)) {
        if !canon_dir.starts_with(&canon_root) {
            return None;
        }
    }

    if file_path.exists() {
        if let Ok(raw_disk) = fs::read(&file_path) {
            if is_png_magic_bytes(&raw_disk) {
                if let Ok(img) = image::load_from_memory_with_format(&raw_disk, image::ImageFormat::Png) {
                    return Some(img.to_rgba8());
                }
            }
        }
        let _ = fs::remove_file(&file_path);
    }

    let resp = client.get(png_url.trim()).send().await.ok()?;
    if !resp.status().is_success() {
        return None;
    }
    let ct = resp
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_ascii_lowercase();
    if ct.contains("webp") {
        return None;
    }
    let bytes = resp.bytes().await.ok()?;
    if !is_png_magic_bytes(&bytes) {
        return None;
    }
    let img = image::load_from_memory_with_format(&bytes, image::ImageFormat::Png).ok()?;
    let _ = fs::write(&file_path, &bytes);
    Some(img.to_rgba8())
}

pub async fn render_stw_exclusives_showcase_card(
    client: &Client,
    title_label: &str,
    items: &[StwShowcaseItem],
) -> Result<(Vec<u8>, String, usize), String> {
    let shown: Vec<&StwShowcaseItem> = items.iter().take(24).collect();
    let count = shown.len().max(1) as u32;
    let cols: u32 = if count <= 1 {
        1
    } else if count <= 4 {
        2
    } else if count <= 9 {
        3
    } else if count <= 16 {
        4
    } else {
        6
    };
    let rows: u32 = (count + cols - 1) / cols;
    let pad: u32 = 28;
    let gap: u32 = 12;
    let tile_w: u32 = if cols == 1 { 280 } else if cols <= 3 { 188 } else { 156 };
    let tile_h: u32 = tile_w + 26;
    let header_h: u32 = 104;
    let footer_h: u32 = 46;
    let width = (pad * 2 + cols * tile_w + (cols - 1) * gap).max(620);
    let height = header_h + rows * tile_h + (rows.saturating_sub(1)) * gap + footer_h + pad;

    let mut canvas = RgbaImage::from_fn(width, height, |_x, y| {
        let t = y as f32 / height.max(1) as f32;
        Rgba([
            (11.0 + 12.0 * t) as u8,
            (16.0 + 13.0 * t) as u8,
            (28.0 + 18.0 * t) as u8,
            255,
        ])
    });

    // Header accent
    draw_filled_rect_mut(
        &mut canvas,
        Rect::at(pad as i32, 16).of_size(width - pad * 2, 74),
        Rgba([15, 23, 42, 238]),
    );
    draw_filled_rect_mut(
        &mut canvas,
        Rect::at(pad as i32, 16).of_size(7, 74),
        Rgba([245, 197, 66, 255]),
    );

    let grid_total_w = cols * tile_w + (cols - 1) * gap;
    let start_x = (width.saturating_sub(grid_total_w)) / 2;

    for (idx, item) in shown.iter().enumerate() {
        let col = (idx as u32) % cols;
        let row = (idx as u32) / cols;
        let x = start_x + col * (tile_w + gap);
        let y = header_h + row * (tile_h + gap);
        let (outer, inner, bar) = rarity_colors(&item.rarity, true);
        draw_bordered_tile(&mut canvas, x, y, tile_w, tile_h, outer, inner, bar, true);

        if let Some(icon) = cache_stw_exclusive_png(
            client,
            &item.category,
            &item.template_id,
            &item.png_url,
        )
        .await
        {
            let target_dim = tile_w.saturating_sub(24).min(tile_h.saturating_sub(42));
            let scaled = imageops::resize(
                &icon,
                target_dim,
                target_dim,
                imageops::FilterType::Triangle,
            );
            let ix = x + (tile_w.saturating_sub(scaled.width())) / 2;
            let iy = y + (tile_h.saturating_sub(28 + scaled.height())) / 2;
            imageops::overlay(&mut canvas, &scaled, ix as i64, iy as i64);
        }
    }

    draw_filled_rect_mut(
        &mut canvas,
        Rect::at(pad as i32, (height - footer_h - 10) as i32).of_size(width - pad * 2, 36),
        Rgba([15, 23, 42, 235]),
    );
    draw_filled_rect_mut(
        &mut canvas,
        Rect::at(0, (height - 5) as i32).of_size(width, 5),
        Rgba([245, 197, 66, 255]),
    );

    let png_bytes = encode_png_under_limit(&canvas, MAX_DISCORD_BYTES)?;
    let filename = format!("projectr_stw_{}.png", sanitize_stw_token(title_label));
    Ok((png_bytes, filename, shown.len()))
}
