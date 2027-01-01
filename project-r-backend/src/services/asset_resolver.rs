use crate::db::VaultStore;
use chrono::Utc;
use dashmap::DashMap;
use project_r_shared::{AssetManifestEntry, AssetVariantInfo};
use reqwest::Client;
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, OnceLock, RwLock};
use std::time::Duration;

pub const PNG_CACHE_ROOT: &str = "./cache/assets/png";
pub const STW_CACHE_ROOT: &str = "assets/cache/stw";
pub const GG_ITEMS_CACHE_FILE: &str = "./cache/cosmetics/fortnite_gg_items.json";
pub const FORTNITE_API_COSMETICS_ALL: &str = "https://fortnite-api.com/v2/cosmetics?language=en";
#[allow(dead_code)]
pub const FORTNITE_API_SHOP: &str = "https://fortnite-api.com/v2/shop?language=en";
pub const FORTNITE_GG_ITEMS_URL: &str = "https://fortnite.gg/api/items.json";

const PNG_MAGIC_BYTES: [u8; 8] = [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A];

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

fn exclusive_catalog() -> &'static HashMap<String, &'static str> {
    static CATALOG: OnceLock<HashMap<String, &'static str>> = OnceLock::new();
    CATALOG.get_or_init(|| {
        let raw = include_str!("../../../data/exclusive_catalog.json");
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

pub fn is_png_magic_bytes(bytes: &[u8]) -> bool {
    bytes.len() >= PNG_MAGIC_BYTES.len() && bytes[..PNG_MAGIC_BYTES.len()] == PNG_MAGIC_BYTES
}

pub fn sanitize_asset_segment(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.len() > 160 || trimmed.contains("..") {
        return Err("Invalid asset path segment".to_string());
    }
    if !trimmed
        .bytes()
        .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
    {
        return Err("Asset path segment contains disallowed characters".to_string());
    }
    Ok(trimmed.to_string())
}

pub fn is_allowed_png_source_url(url: &str) -> bool {
    let trimmed = url.trim();
    if !trimmed.starts_with("https://") {
        return false;
    }
    let lower = trimmed.to_ascii_lowercase();
    if lower.ends_with(".webp")
        || lower.ends_with(".jpg")
        || lower.ends_with(".jpeg")
        || lower.ends_with(".svg")
        || lower.contains(".webp?")
        || lower.contains(".jpg?")
    {
        return false;
    }
    let without_scheme = &trimmed["https://".len()..];
    let host = without_scheme
        .split('/')
        .next()
        .unwrap_or("")
        .to_ascii_lowercase();
    let allowed_host = host == "fortnite.gg"
        || host == "fortnite-api.com"
        || (host == "cdn.jsdelivr.net"
            && lower.contains("cdn.jsdelivr.net/gh/peglegfn/peglegresources/"));
    allowed_host && lower.contains(".png")
}

pub fn is_blocked_cosmetic_name_or_id(id: &str, name: &str) -> bool {
    let id_l = id.trim().to_ascii_lowercase();
    let name_l = name.trim().to_ascii_lowercase();
    if id_l.is_empty() || name_l.is_empty() {
        return true;
    }
    let bad_tokens = [
        "tbd",
        "placeholder",
        "devtest",
        "npc_",
        "bot_",
        "ai_boss",
        "test_character",
        "defaultpickaxe",
        "defaultglider",
        "cid_001_athena_commando_f_default",
        "cid_002_athena_commando_f_default",
        "cid_003_athena_commando_f_default",
        "cid_004_athena_commando_f_default",
        "cid_005_athena_commando_m_default",
        "cid_006_athena_commando_m_default",
        "cid_007_athena_commando_m_default",
        "cid_008_athena_commando_m_default",
        "scrapped",
        "removed",
        "encrypted",
        "staging",
        "donotship",
        "do_not_ship",
        "do_not_use",
        "devonly",
        "dev_only",
        "test_god",
        "pickaxe_dev",
        "debug_blaster",
        "rainbow_crystal",
        "spectrolite",
        "moonglow",
        "vindertech_mechanical",
        "t_icon_ph",
        "_ph_",
        "missing_icon",
    ];
    bad_tokens
        .iter()
        .any(|tok| id_l.contains(tok) || name_l.contains(tok))
}

pub fn normalize_category_dir(backend_type_or_prefix: &str) -> &'static str {
    let lower = backend_type_or_prefix.trim().to_ascii_lowercase();
    if lower.contains("backpack") || lower.starts_with("bid_") {
        "backblings"
    } else if lower.contains("pickaxe") || lower.starts_with("pickaxe_") {
        "pickaxes"
    } else if lower.contains("glider") || lower.starts_with("glider_") || lower.contains("umbrella") {
        "gliders"
    } else if lower.contains("contrail") || lower.contains("skydive") {
        "contrails"
    } else if lower.contains("dance") || lower.contains("emote") || lower.starts_with("eid_") {
        "emotes"
    } else if lower.contains("wrap") || lower.starts_with("wrap_") {
        "wraps"
    } else if lower.contains("loading") {
        "loading_screens"
    } else if lower.contains("music") {
        "music_packs"
    } else if lower.contains("shoe") || lower.contains("kicks") {
        "shoes"
    } else if lower.contains("car") || lower.contains("vehicle") {
        "vehicles"
    } else if lower.contains("sparks") || lower.contains("instrument") || lower.contains("guitar") || lower.contains("bass") || lower.contains("drums") || lower.contains("mic") || lower.contains("keyboard") {
        "instruments"
    } else if lower.contains("track") || lower.contains("song") {
        "jam_tracks"
    } else if lower.contains("hero") || lower.starts_with("hid_") {
        "stw_heroes"
    } else if lower.contains("schematic") || lower.starts_with("wid_") || lower.starts_with("sid_") {
        "stw_items"
    } else if lower.contains("trap") || lower.starts_with("tid_") {
        "stw_traps"
    } else {
        "outfits"
    }
}

pub fn template_prefix_for_category(category_dir: &str) -> &'static str {
    match category_dir {
        "backblings" => "AthenaBackpack",
        "pickaxes" => "AthenaPickaxe",
        "gliders" => "AthenaGlider",
        "contrails" => "AthenaSkyDiveContrail",
        "emotes" => "AthenaDance",
        "wraps" => "AthenaItemWrap",
        "loading_screens" => "AthenaLoadingScreen",
        "music_packs" => "AthenaMusicPack",
        "shoes" => "CosmeticShoes",
        "vehicles" => "VehicleCosmetics_Body",
        "instruments" => "SparksGuitar",
        "jam_tracks" => "SparksSong",
        "stw_heroes" => "Hero",
        "stw_items" | "stw_traps" => "Schematic",
        _ => "AthenaCharacter",
    }
}

pub fn detect_exclusive_with_styles(
    bare_or_template: &str,
    variant_tags: &[String],
) -> Option<&'static str> {
    let raw = bare_or_template
        .split(':')
        .last()
        .unwrap_or(bare_or_template)
        .trim()
        .to_ascii_lowercase();
    let canonical = resolve_legacy_alias(&raw);
    let normalized_tags: Vec<String> = variant_tags
        .iter()
        .map(|t| t.trim().to_ascii_lowercase())
        .filter(|t| !t.is_empty())
        .collect();

    if let Some((_, reason)) = EXCLUSIVE_BY_ID
        .iter()
        .find(|(id, _)| *id == raw || *id == canonical)
    {
        return Some(*reason);
    }

    for (rule_id, req_tags, style_reason, item_reason) in EXCLUSIVE_STYLE_RULES {
        if *rule_id == raw || *rule_id == canonical {
            if !normalized_tags.is_empty()
                && normalized_tags
                    .iter()
                    .any(|tag| req_tags.iter().any(|req| tag.contains(req)))
            {
                return Some(*style_reason);
            }
            return Some(*item_reason);
        }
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
        return Some("Victory Umbrella (Seasonal / Mode Exclusive)");
    }
    if raw.starts_with("pickaxe_id_stw00") && raw.contains("_tier_") {
        return Some("Save the World Campaign Pickaxe Progression");
    }

    None
}

pub fn is_exclusive_bare_id(bare_id: &str) -> bool {
    detect_exclusive_with_styles(bare_id, &[]).is_some()
}

#[derive(Clone)]
pub struct AssetResolverService {
    http: Client,
    store: Arc<VaultStore>,
    cache_root: PathBuf,
    gg_map: Arc<RwLock<HashMap<String, String>>>,
    manifest_cache: Arc<DashMap<String, AssetManifestEntry>>,
    memory_pngs: Arc<DashMap<String, Vec<u8>>>,
}

impl AssetResolverService {
    pub fn new(store: Arc<VaultStore>) -> Self {
        let _ = fs::create_dir_all(PNG_CACHE_ROOT);
        let http = Client::builder()
            .timeout(Duration::from_secs(12))
            .user_agent("ProjectR-AssetResolver/1.0")
            .build()
            .unwrap_or_else(|_| Client::new());

        let mut initial_gg = HashMap::new();
        if let Ok(raw) = fs::read_to_string(GG_ITEMS_CACHE_FILE) {
            if let Ok(obj) = serde_json::from_str::<HashMap<String, Value>>(&raw) {
                for (k, v) in obj {
                    let clean_k = k.trim().to_ascii_lowercase();
                    let num = v
                        .as_str()
                        .map(|s| s.trim().to_string())
                        .or_else(|| v.as_u64().map(|n| n.to_string()))
                        .unwrap_or_default();
                    if !clean_k.is_empty() && num.chars().all(|c| c.is_ascii_digit()) && !num.is_empty() {
                        initial_gg.insert(clean_k, num);
                    }
                }
            }
        }

        let manifest_cache = DashMap::new();
        if let Ok(existing) = store.list_asset_manifest() {
            for entry in existing {
                manifest_cache.insert(entry.bare_id.to_ascii_lowercase(), entry);
            }
        }

        Self {
            http,
            store,
            cache_root: PathBuf::from(PNG_CACHE_ROOT),
            gg_map: Arc::new(RwLock::new(initial_gg)),
            manifest_cache: manifest_cache.into(),
            memory_pngs: Arc::new(DashMap::new()),
        }
    }

    pub fn lookup_gg_id(&self, bare_or_template: &str) -> Option<String> {
        let bare = bare_or_template
            .split(':')
            .last()
            .unwrap_or(bare_or_template)
            .trim()
            .to_ascii_lowercase();
        if bare.is_empty() {
            return None;
        }
        let guard = self.gg_map.read().ok()?;
        if let Some(found) = guard.get(&bare) {
            return Some(found.clone());
        }
        let alias = resolve_legacy_alias(&bare);
        guard.get(alias).cloned()
    }

    pub async fn sync_manifests(&self) -> Result<(usize, usize), String> {
        let mut gg_count = 0usize;
        if let Ok(resp) = self.http.get(FORTNITE_GG_ITEMS_URL).send().await {
            if resp.status().is_success() {
                if let Ok(raw_map) = resp.json::<HashMap<String, Value>>().await {
                    let mut normalized = HashMap::with_capacity(raw_map.len());
                    for (k, v) in &raw_map {
                        let ck = k.trim().to_ascii_lowercase();
                        let num = v
                            .as_str()
                            .map(|s| s.trim().to_string())
                            .or_else(|| v.as_u64().map(|n| n.to_string()))
                            .unwrap_or_default();
                        if !ck.is_empty() && !num.is_empty() && num.chars().all(|c| c.is_ascii_digit()) {
                            normalized.insert(ck, num);
                        }
                    }
                    gg_count = normalized.len();
                    if gg_count > 1000 {
                        if let Some(parent) = Path::new(GG_ITEMS_CACHE_FILE).parent() {
                            let _ = fs::create_dir_all(parent);
                        }
                        if let Ok(serialized) = serde_json::to_string(&normalized) {
                            let _ = fs::write(GG_ITEMS_CACHE_FILE, serialized);
                        }
                        if let Ok(mut guard) = self.gg_map.write() {
                            *guard = normalized;
                        }
                    }
                }
            }
        }

        let mut indexed = 0usize;
        let resp = self
            .http
            .get(FORTNITE_API_COSMETICS_ALL)
            .send()
            .await
            .map_err(|e| format!("Failed querying Fortnite-API.com: {e}"))?;
        if !resp.status().is_success() {
            return Err(format!("Fortnite-API.com returned HTTP {}", resp.status()));
        }
        let body: Value = resp
            .json()
            .await
            .map_err(|e| format!("Failed decoding Fortnite-API.com JSON: {e}"))?;

        let sections = ["br", "tracks", "instruments", "cars", "lego"];
        for sec in sections {
            let Some(arr) = body["data"][sec].as_array() else {
                continue;
            };
            for item in arr {
                let Some(id) = item["id"].as_str().map(str::trim).filter(|s| !s.is_empty()) else {
                    continue;
                };
                let Some(name) = item["name"].as_str().map(str::trim).filter(|s| !s.is_empty()) else {
                    continue;
                };
                let backend_type = item["type"]["backendValue"]
                    .as_str()
                    .unwrap_or(match sec {
                        "cars" => "VehicleCosmetics_Body",
                        "instruments" => "SparksGuitar",
                        "tracks" => "SparksSong",
                        _ => "AthenaCharacter",
                    });
                let cat_dir = normalize_category_dir(backend_type);
                let template_id = if id.contains(':') {
                    id.to_string()
                } else {
                    format!("{backend_type}:{id}")
                };
                let bare_lower = id.to_ascii_lowercase();
                let gg_id = self.lookup_gg_id(&bare_lower);

                let api_png = item["images"]["icon"]
                    .as_str()
                    .or_else(|| item["images"]["smallIcon"].as_str())
                    .or_else(|| item["images"]["large"].as_str())
                    .or_else(|| item["albumArt"].as_str())
                    .filter(|u| is_allowed_png_source_url(u))
                    .map(ToString::to_string);

                let source_png_url = gg_id
                    .as_ref()
                    .map(|num| format!("https://fortnite.gg/img/items/{num}/icon.png"))
                    .or(api_png);

                let mut variants = Vec::new();
                if let Some(var_groups) = item["variants"].as_array() {
                    for vg in var_groups {
                        let channel = vg["channel"].as_str().unwrap_or("Style").to_string();
                        if let Some(opts) = vg["options"].as_array() {
                            for opt in opts {
                                let tag = opt["tag"].as_str().unwrap_or("").trim().to_string();
                                if tag.is_empty() {
                                    continue;
                                }
                                let vname = opt["name"].as_str().unwrap_or(&tag).to_string();
                                let vurl = opt["image"]
                                    .as_str()
                                    .filter(|u| is_allowed_png_source_url(u))
                                    .map(ToString::to_string);
                                variants.push(AssetVariantInfo {
                                    channel: channel.clone(),
                                    tag,
                                    name: vname,
                                    png_path: None,
                                    source_url: vurl,
                                });
                            }
                        }
                    }
                }

                let rarity_backend = item["rarity"]["backendValue"]
                    .as_str()
                    .unwrap_or("EFortRarity::Common")
                    .to_string();
                let series_backend = item["series"]["backendValue"].as_str().map(ToString::to_string);
                let chapter = item["introduction"]["chapter"].as_str().map(ToString::to_string);
                let season = item["introduction"]["season"].as_str().map(ToString::to_string);

                let safe_id = sanitize_asset_segment(id).unwrap_or_else(|_| bare_lower.clone());
                let local_png_path = format!("{PNG_CACHE_ROOT}/{cat_dir}/{safe_id}.png");

                let entry = AssetManifestEntry {
                    template_id,
                    bare_id: id.to_string(),
                    category: cat_dir.to_string(),
                    name: name.to_string(),
                    rarity_backend,
                    series_backend,
                    chapter,
                    season,
                    gg_id,
                    source_png_url,
                    local_png_path,
                    sha256: String::new(),
                    clean_released: !is_blocked_cosmetic_name_or_id(id, name),
                    exclusive: is_exclusive_bare_id(id),
                    variants,
                    updated_at: Utc::now(),
                };
                self.manifest_cache.insert(bare_lower, entry.clone());
                let _ = self.store.upsert_asset_manifest(&entry);
                indexed += 1;
            }
        }

        Ok((indexed, gg_count))
    }

    pub fn search_cosmetics(
        &self,
        query: &str,
        category_filter: Option<&str>,
        clean_only: bool,
        limit: usize,
    ) -> Vec<AssetManifestEntry> {
        let q = query.trim().to_ascii_lowercase();
        let cat_filter = category_filter.map(|c| c.trim().to_ascii_lowercase());
        let mut results: Vec<AssetManifestEntry> = self
            .manifest_cache
            .iter()
            .map(|r| r.value().clone())
            .filter(|entry| {
                if clean_only && !entry.clean_released {
                    return false;
                }
                if let Some(ref cf) = cat_filter {
                    if !cf.is_empty() && cf != "all" && !entry.category.eq_ignore_ascii_case(cf) {
                        return false;
                    }
                }
                if q.is_empty() {
                    return true;
                }
                entry.name.to_ascii_lowercase().contains(&q)
                    || entry.bare_id.to_ascii_lowercase().contains(&q)
                    || entry.template_id.to_ascii_lowercase().contains(&q)
            })
            .collect();
        results.sort_by(|a, b| {
            let a_exact = a.bare_id.eq_ignore_ascii_case(&q) || a.name.eq_ignore_ascii_case(&q);
            let b_exact = b.bare_id.eq_ignore_ascii_case(&q) || b.name.eq_ignore_ascii_case(&q);
            b_exact.cmp(&a_exact).then_with(|| a.name.cmp(&b.name))
        });
        results.truncate(limit.clamp(1, 200));
        results
    }

    pub fn list_clean_template_ids(&self, max_items: usize) -> Vec<AssetManifestEntry> {
        let mut out: Vec<AssetManifestEntry> = self
            .manifest_cache
            .iter()
            .map(|r| r.value().clone())
            .filter(|e| e.clean_released)
            .collect();
        out.sort_by(|a, b| a.template_id.cmp(&b.template_id));
        out.truncate(max_items);
        out
    }

    async fn fetch_verified_png(&self, url: &str) -> Result<Vec<u8>, String> {
        if !is_allowed_png_source_url(url) {
            return Err(format!("Blocked non-PNG or disallowed host URL: {url}"));
        }
        let resp = self
            .http
            .get(url)
            .send()
            .await
            .map_err(|e| format!("PNG fetch failed for {url}: {e}"))?;
        if !resp.status().is_success() {
            return Err(format!("HTTP {} fetching {url}", resp.status()));
        }
        let content_type = resp
            .headers()
            .get(reqwest::header::CONTENT_TYPE)
            .and_then(|v| v.to_str().ok())
            .unwrap_or("")
            .to_ascii_lowercase();
        if !content_type.contains("image/png") {
            return Err(format!("Rejected non-PNG Content-Type '{content_type}' from {url}"));
        }
        let bytes = resp
            .bytes()
            .await
            .map_err(|e| format!("Failed reading PNG body: {e}"))?;
        if !is_png_magic_bytes(&bytes) {
            return Err(format!("Rejected response without PNG magic bytes from {url}"));
        }
        Ok(bytes.to_vec())
    }

    pub async fn get_or_fetch_png(
        &self,
        category_raw: &str,
        template_id_raw: &str,
        variant_tag_raw: Option<&str>,
    ) -> Result<(Vec<u8>, String), String> {
        let category = sanitize_asset_segment(category_raw)?;
        let bare_input = template_id_raw
            .split(':')
            .last()
            .unwrap_or(template_id_raw);
        let template_id = sanitize_asset_segment(bare_input)?;
        let variant_tag = match variant_tag_raw.map(str::trim).filter(|s| !s.is_empty()) {
            Some(v) => Some(sanitize_asset_segment(v)?),
            None => None,
        };

        let filename = match &variant_tag {
            Some(v) => format!("{template_id}_{v}.png"),
            None => format!("{template_id}.png"),
        };
        let cache_key = format!("{category}/{filename}");

        if let Some(mem) = self.memory_pngs.get(&cache_key) {
            let bytes = mem.value().clone();
            if is_png_magic_bytes(&bytes) {
                return Ok((bytes, cache_key));
            }
        }

        let dir_path = self.cache_root.join(&category);
        fs::create_dir_all(&dir_path).map_err(|e| format!("Failed creating PNG dir: {e}"))?;
        let file_path = dir_path.join(&filename);
        let canonical_root = fs::canonicalize(&self.cache_root).unwrap_or_else(|_| self.cache_root.clone());
        let canonical_dir = fs::canonicalize(&dir_path).unwrap_or_else(|_| dir_path.clone());
        if !canonical_dir.starts_with(&canonical_root) {
            return Err("Path traversal denied".to_string());
        }

        if file_path.exists() {
            if let Ok(disk_bytes) = fs::read(&file_path) {
                if is_png_magic_bytes(&disk_bytes) {
                    self.memory_pngs.insert(cache_key.clone(), disk_bytes.clone());
                    return Ok((disk_bytes, cache_key));
                }
                let _ = fs::remove_file(&file_path);
            }
        }

        let bare_lower = template_id.to_ascii_lowercase();
        let canonical_bare = resolve_legacy_alias(&bare_lower);

        let mut candidate_urls: Vec<String> = Vec::new();
        if let Some(entry) = self
            .manifest_cache
            .get(&bare_lower)
            .or_else(|| self.manifest_cache.get(canonical_bare))
        {
            if let Some(ref vtag) = variant_tag {
                for v in &entry.variants {
                    if v.tag.eq_ignore_ascii_case(vtag) {
                        if let Some(ref vu) = v.source_url {
                            candidate_urls.push(vu.clone());
                        }
                    }
                }
            }
            if let Some(ref u) = entry.source_png_url {
                candidate_urls.push(u.clone());
            }
        }

        if let Some(gg_num) = self.lookup_gg_id(canonical_bare) {
            let gg_icon = format!("https://fortnite.gg/img/items/{gg_num}/icon.png");
            let gg_feat = format!("https://fortnite.gg/img/items/{gg_num}/featured.png");
            if !candidate_urls.contains(&gg_icon) {
                candidate_urls.insert(0, gg_icon);
            }
            if !candidate_urls.contains(&gg_feat) {
                candidate_urls.push(gg_feat);
            }
        }

        let fallback_api = match category.as_str() {
            "vehicles" => format!("https://fortnite-api.com/images/cosmetics/cars/{canonical_bare}/icon.png"),
            "instruments" => format!("https://fortnite-api.com/images/cosmetics/instruments/{canonical_bare}/icon.png"),
            "jam_tracks" => format!("https://fortnite-api.com/images/cosmetics/tracks/{canonical_bare}/albumart.png"),
            _ => format!("https://fortnite-api.com/images/cosmetics/br/{canonical_bare}/icon.png"),
        };
        if !candidate_urls.contains(&fallback_api) {
            candidate_urls.push(fallback_api);
        }

        let mut last_err = String::from("No PNG URL candidates available");
        for url in candidate_urls {
            match self.fetch_verified_png(&url).await {
                Ok(png_bytes) => {
                    let mut hasher = Sha256::new();
                    hasher.update(&png_bytes);
                    let sha256 = format!("{:x}", hasher.finalize());

                    let _ = fs::write(&file_path, &png_bytes);
                    self.memory_pngs.insert(cache_key.clone(), png_bytes.clone());

                    let mut entry = self
                        .manifest_cache
                        .get(&bare_lower)
                        .map(|r| r.value().clone())
                        .unwrap_or_else(|| AssetManifestEntry {
                            template_id: format!(
                                "{}:{}",
                                template_prefix_for_category(&category),
                                template_id
                            ),
                            bare_id: template_id.clone(),
                            category: category.clone(),
                            name: template_id.replace('_', " "),
                            rarity_backend: "EFortRarity::Rare".to_string(),
                            series_backend: None,
                            chapter: None,
                            season: None,
                            gg_id: self.lookup_gg_id(canonical_bare),
                            source_png_url: Some(url.clone()),
                            local_png_path: file_path.to_string_lossy().to_string(),
                            sha256: sha256.clone(),
                            clean_released: !is_blocked_cosmetic_name_or_id(&template_id, &template_id),
                            exclusive: is_exclusive_bare_id(&template_id),
                            variants: vec![],
                            updated_at: Utc::now(),
                        });
                    entry.sha256 = sha256;
                    entry.local_png_path = file_path.to_string_lossy().to_string();
                    entry.source_png_url = Some(url);
                    entry.updated_at = Utc::now();
                    self.manifest_cache.insert(bare_lower.clone(), entry.clone());
                    let _ = self.store.upsert_asset_manifest(&entry);

                    return Ok((png_bytes, cache_key));
                }
                Err(err) => last_err = err,
            }
        }

        Err(last_err)
    }

    pub async fn fetch_and_cache_stw_png(
        &self,
        category_raw: &str,
        bare_id_raw: &str,
        source_url: &str,
    ) -> Result<(Vec<u8>, String), String> {
        let category = sanitize_asset_segment(category_raw)?;
        let bare = bare_id_raw.split(':').last().unwrap_or(bare_id_raw);
        let safe_id = sanitize_asset_segment(bare)?;

        let root = PathBuf::from(STW_CACHE_ROOT);
        let dir_path = root.join(&category);
        fs::create_dir_all(&dir_path)
            .map_err(|e| format!("Failed creating STW PNG cache dir: {e}"))?;

        let canonical_root = fs::canonicalize(&root).unwrap_or_else(|_| root.clone());
        let canonical_dir = fs::canonicalize(&dir_path).unwrap_or_else(|_| dir_path.clone());
        if !canonical_dir.starts_with(&canonical_root) {
            return Err("Path traversal denied".to_string());
        }

        let filename = format!("{safe_id}.png");
        let file_path = dir_path.join(&filename);
        let rel_key = format!("assets/cache/stw/{category}/{filename}");

        if file_path.exists() {
            if let Ok(disk_bytes) = fs::read(&file_path) {
                if is_png_magic_bytes(&disk_bytes) {
                    return Ok((disk_bytes, rel_key));
                }
                let _ = fs::remove_file(&file_path);
            }
        }

        let png_bytes = self.fetch_verified_png(source_url).await?;
        let _ = fs::write(&file_path, &png_bytes);
        Ok((png_bytes, rel_key))
    }
}
