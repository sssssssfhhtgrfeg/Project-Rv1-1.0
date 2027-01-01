use project_r_shared::{McpItem, McpProfile, McpProfileId};
use serde_json::json;
use std::collections::BTreeMap;

/// Discrete Save the World client eras spanning Cert-CL-3532353 (Early Access) through v44.10+ (UE5).
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub enum StwBuildEra {
    /// Cert-CL-3532353 .. v4.10: Skill Tree + Research Tree nodes, legacy crit/dual-element rolls
    PreRecombobulator,
    /// v4.20 .. v6.20: Recombobulator alterations introduced, still pre-Hero Loadout / Skill Tree
    EarlyRecombobulator,
    /// v6.30 .. v7.40: Upgrade & Research Labs unlocked (120/120), Joel & Karolina added
    ResearchLabs,
    /// v8.00 .. v13.10: Commander + 5 Support Hero Loadouts (9 presets), PL 130/131 cap
    HeroLoadout,
    /// v13.20 .. v44.10+: Ventures Level 50 + Superchargers up to PL 145 / Item PL 144
    VenturesSupercharger,
}

#[derive(Debug, Clone)]
pub struct StwEraContext {
    pub raw_build: String,
    pub client_cl: u64,
    #[allow(dead_code)]
    pub major: u32,
    #[allow(dead_code)]
    pub minor: u32,
    pub era: StwBuildEra,
    pub max_account_pl: u32,
    pub max_schematic_level: u32,
    pub max_item_pl: u32,
    pub uses_legacy_skill_tree: bool,
    pub uses_hero_loadout_v2: bool,
    pub supports_superchargers: bool,
}

/// Converts a client build string (e.g. "Cert-CL-3532353", "4.10", "10.40", "14.60", "44.10")
/// into a deterministic comparable build changelist (CL).
pub fn parse_client_cl(raw: &str) -> (u64, u32, u32) {
    let trimmed = raw.trim();
    let lower = trimmed.to_ascii_lowercase();

    // Direct CL-number parsing (e.g. Cert-CL-3532353, CL-3700114, ++Fortnite+Release-Cert-CL-3532353)
    if let Some(pos) = lower.find("cl-") {
        let digits: String = lower[pos + 3..]
            .chars()
            .take_while(|c| c.is_ascii_digit())
            .collect();
        if let Ok(cl) = digits.parse::<u64>() {
            if cl <= 3_600_000 {
                return (cl, 1, 8);
            } else if cl <= 4_100_000 {
                return (cl, 4, 10);
            } else if cl <= 4_600_000 {
                return (cl, 6, 30);
            } else if cl <= 6_000_000 {
                return (cl, 8, 51);
            } else if cl <= 13_800_000 {
                return (cl, 12, 61);
            } else {
                return (cl, 14, 60);
            }
        }
    }

    if lower.starts_with("ot") {
        let ot_num: u32 = lower
            .trim_start_matches("ot")
            .trim_start_matches(['-', '_'])
            .split('.')
            .next()
            .and_then(|s| s.parse::<u32>().ok())
            .unwrap_or(11);
        return (3_500_000 + u64::from(ot_num) * 1_000, 0, ot_num);
    }

    let cleaned = trimmed.trim_start_matches('v').trim_start_matches('V');
    let mut parts = cleaned.split('.');
    let major = parts
        .next()
        .and_then(|s| s.parse::<u32>().ok())
        .unwrap_or(44);
    let minor = parts
        .next()
        .and_then(|s| {
            s.chars()
                .take_while(|c| c.is_ascii_digit())
                .collect::<String>()
                .parse::<u32>()
                .ok()
        })
        .unwrap_or(10);

    // Monotonic CL mapping matching Epic chapter releases from Cert-CL-3532353 -> v44.10+
    let cl = match (major, minor) {
        (0, _) => 3_510_000 + u64::from(minor) * 100,
        (1..=3, _) => 3_532_353 + u64::from(major) * 120_000 + u64::from(minor) * 1_000,
        (4, m) if m <= 10 => 4_010_000 + u64::from(m) * 1_000,
        (4..=5, _) => 4_120_000 + u64::from(major - 4) * 200_000 + u64::from(minor) * 1_000,
        (6, m) if m < 30 => 4_450_000 + u64::from(m) * 1_000,
        (6..=7, _) => 4_550_000 + u64::from(major - 6) * 250_000 + u64::from(minor) * 1_000,
        (8..=12, _) => 5_200_000 + u64::from(major - 8) * 1_200_000 + u64::from(minor) * 5_000,
        (13, m) if m < 20 => 13_400_000 + u64::from(m) * 5_000,
        _ => 13_800_000 + u64::from(major) * 1_000_000 + u64::from(minor) * 5_000,
    };
    (cl, major, minor)
}

pub fn resolve_stw_era(build_version: &str) -> StwEraContext {
    let (client_cl, major, minor) = parse_client_cl(build_version);
    let era = if major < 4 || (major == 4 && minor <= 10) || client_cl <= 4_050_000 {
        StwBuildEra::PreRecombobulator
    } else if major < 6 || (major == 6 && minor < 30) {
        StwBuildEra::EarlyRecombobulator
    } else if major < 8 {
        StwBuildEra::ResearchLabs
    } else if major < 13 || (major == 13 && minor < 20) {
        StwBuildEra::HeroLoadout
    } else {
        StwBuildEra::VenturesSupercharger
    };

    let (max_account_pl, max_schematic_level, max_item_pl) = match era {
        StwBuildEra::PreRecombobulator
        | StwBuildEra::EarlyRecombobulator
        | StwBuildEra::ResearchLabs
        | StwBuildEra::HeroLoadout => (131, 50, 130),
        StwBuildEra::VenturesSupercharger => (145, 60, 144),
    };

    StwEraContext {
        raw_build: build_version.trim().to_string(),
        client_cl,
        major,
        minor,
        era,
        max_account_pl,
        max_schematic_level,
        max_item_pl,
        uses_legacy_skill_tree: matches!(
            era,
            StwBuildEra::PreRecombobulator | StwBuildEra::EarlyRecombobulator
        ),
        uses_hero_loadout_v2: matches!(
            era,
            StwBuildEra::HeroLoadout | StwBuildEra::VenturesSupercharger
        ),
        supports_superchargers: era == StwBuildEra::VenturesSupercharger,
    }
}

/// Adapts an MCP profile for serialization to a specific Fortnite build era:
/// 1. Drops any item whose `introduced_cl` exceeds `client_cl`.
/// 2. Clamps schematic/hero/worker/defender `level`, `power_level`, and `tier` cleanly to era limits.
/// 3. Strips pre-v13.20 Supercharger tags or post-v6.30 Hero Loadout presets when serving older clients.
/// 4. Populates Pre-v6.30 SkillTree_* / ResearchTree_* attributes when serving Pre-Recombobulator / Early builds.
pub fn adapt_profile_for_client(
    source: &McpProfile,
    profile_id: McpProfileId,
    build_version: &str,
) -> McpProfile {
    let ctx = resolve_stw_era(build_version);
    let mut adapted = source.clone();
    adapted.version = ctx.raw_build.clone();

    let mut filtered_items = BTreeMap::<String, McpItem>::new();
    for (guid, item) in &source.items {
        let introduced_cl = item
            .attributes
            .get("introduced_cl")
            .and_then(|v| v.as_u64())
            .unwrap_or(3_532_353);
        if introduced_cl > ctx.client_cl {
            continue;
        }
        if !ctx.supports_superchargers
            && (item.template_id.contains("Supercharger")
                || item.template_id.contains("Voucher_"))
        {
            continue;
        }
        if !ctx.uses_hero_loadout_v2 && item.template_id.starts_with("CampaignHeroLoadout:") {
            continue;
        }

        let mut cloned = item.clone();
        if let Some(obj) = cloned.attributes.as_object_mut() {
            if let Some(level) = obj.get("level").and_then(|v| v.as_u64()) {
                if level > u64::from(ctx.max_schematic_level) {
                    obj.insert("level".to_string(), json!(ctx.max_schematic_level));
                }
            }
            if let Some(pl) = obj.get("power_level").and_then(|v| v.as_u64()) {
                if pl > u64::from(ctx.max_item_pl) {
                    obj.insert("power_level".to_string(), json!(ctx.max_item_pl));
                }
            }
            if !ctx.supports_superchargers {
                obj.remove("supercharged");
                obj.remove("max_level_bonus");
                if let Some(max_pl) = obj.get("max_power_level").and_then(|v| v.as_u64()) {
                    if max_pl > 130 {
                        obj.insert("max_power_level".to_string(), json!(130));
                    }
                }
            }
            if ctx.era == StwBuildEra::PreRecombobulator {
                if let Some(legacy_alt) = obj.get("legacy_alterations").cloned() {
                    if legacy_alt.is_array() {
                        obj.insert("alterations".to_string(), legacy_alt);
                    }
                }
                obj.insert("era_serialized".to_string(), json!("pre_recombobulator"));
            }
        }
        filtered_items.insert(guid.clone(), cloned);
    }

    if profile_id == McpProfileId::Campaign && ctx.uses_legacy_skill_tree {
        for tier in 1..=4 {
            for idx in 1..=35 {
                let skill_id = format!("SkillTree:SkillTree_Tier{tier}_Node{idx:02}");
                filtered_items.entry(skill_id.clone()).or_insert_with(|| McpItem {
                    template_id: skill_id,
                    attributes: json!({
                        "level": 1,
                        "introduced_cl": 3_532_353u64,
                        "item_seen": true
                    }),
                    quantity: 1,
                });
                let research_id = format!("ResearchTree:ResearchTree_Tier{tier}_Node{idx:02}");
                filtered_items
                    .entry(research_id.clone())
                    .or_insert_with(|| McpItem {
                        template_id: research_id,
                        attributes: json!({
                            "level": 1,
                            "introduced_cl": 3_532_353u64,
                            "item_seen": true
                        }),
                        quantity: 1,
                    });
            }
        }
    }

    adapted.items = filtered_items;

    if let Some(attrs) = adapted
        .stats
        .get_mut("attributes")
        .and_then(|v| v.as_object_mut())
    {
        if profile_id == McpProfileId::Campaign
            || profile_id == McpProfileId::Theater0
            || profile_id == McpProfileId::Theater1
            || profile_id == McpProfileId::Theater2
        {
            if let Some(pl) = attrs.get("power_level").and_then(|v| v.as_u64()) {
                if pl > u64::from(ctx.max_account_pl) {
                    attrs.insert("power_level".to_string(), json!(ctx.max_account_pl));
                }
            }
            if !ctx.supports_superchargers {
                attrs.remove("ventures_level");
                attrs.remove("ventures_xp");
            }
            attrs.insert("era_cl".to_string(), json!(ctx.client_cl));
        }
    }

    adapted
}
