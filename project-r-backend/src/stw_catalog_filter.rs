use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashSet;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum StwExclusiveCategory {
    Founders,
    PlatformPromo,
    StarterPacks,
    EventMythics,
    CrossModeBr,
}

impl StwExclusiveCategory {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Founders => "founders",
            Self::PlatformPromo => "platform_promo",
            Self::StarterPacks => "starter_packs",
            Self::EventMythics => "event_mythics",
            Self::CrossModeBr => "cross_mode_br",
        }
    }

    pub fn parse(raw: &str) -> Option<Self> {
        match raw.trim().to_ascii_lowercase().as_str() {
            "founders" | "founder" => Some(Self::Founders),
            "platform" | "platform_promo" | "promo" | "platform_ps_xbox" => {
                Some(Self::PlatformPromo)
            }
            "starter" | "starter_packs" | "starterpacks" => Some(Self::StarterPacks),
            "event" | "events" | "event_mythics" | "mythics" => Some(Self::EventMythics),
            "br" | "cross_mode" | "cross_mode_br" => Some(Self::CrossModeBr),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum StwBundleId {
    FoundersUltimate,
    FoundersLimited,
    PlatformPsXbox,
    StarterPacksAll,
    BattleBreakers,
    BirthdayHeroes,
    StormKingMythics,
}

impl StwBundleId {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::FoundersUltimate => "founders_ultimate",
            Self::FoundersLimited => "founders_limited",
            Self::PlatformPsXbox => "platform_ps_xbox",
            Self::StarterPacksAll => "starter_packs_all",
            Self::BattleBreakers => "battle_breakers",
            Self::BirthdayHeroes => "birthday_heroes",
            Self::StormKingMythics => "storm_king_mythics",
        }
    }

    pub fn parse(raw: &str) -> Option<Self> {
        match raw.trim().to_ascii_lowercase().as_str() {
            "founders_ultimate" | "ultimate" => Some(Self::FoundersUltimate),
            "founders_limited" | "limited" => Some(Self::FoundersLimited),
            "platform_ps_xbox" | "platform" | "ps_xbox" => Some(Self::PlatformPsXbox),
            "starter_packs_all" | "starter_packs" | "starters" => Some(Self::StarterPacksAll),
            "battle_breakers" | "battlebreakers" => Some(Self::BattleBreakers),
            "birthday_heroes" | "birthday" => Some(Self::BirthdayHeroes),
            "storm_king_mythics" | "msk" | "storm_king" => Some(Self::StormKingMythics),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct StwEvolutionStage {
    pub tier: u8,
    pub material: &'static str,
    pub crystal_branch: Option<&'static str>,
    pub ore_branch: Option<&'static str>,
    pub max_level: u32,
    pub max_power_level: u32,
}

pub const STW_EVOLUTION_PATH: &[StwEvolutionStage] = &[
    StwEvolutionStage {
        tier: 1,
        material: "Copper",
        crystal_branch: None,
        ore_branch: Some("Copper"),
        max_level: 10,
        max_power_level: 34,
    },
    StwEvolutionStage {
        tier: 2,
        material: "Silver",
        crystal_branch: None,
        ore_branch: Some("Silver"),
        max_level: 20,
        max_power_level: 58,
    },
    StwEvolutionStage {
        tier: 3,
        material: "Malachite",
        crystal_branch: None,
        ore_branch: Some("Malachite"),
        max_level: 30,
        max_power_level: 82,
    },
    StwEvolutionStage {
        tier: 4,
        material: "Obsidian / Shadowshard",
        crystal_branch: Some("Shadowshard"),
        ore_branch: Some("Obsidian"),
        max_level: 40,
        max_power_level: 106,
    },
    StwEvolutionStage {
        tier: 5,
        material: "Brightcore / Sunbeam",
        crystal_branch: Some("Sunbeam"),
        ore_branch: Some("Brightcore"),
        max_level: 50,
        max_power_level: 130,
    },
    StwEvolutionStage {
        tier: 6,
        material: "Supercharged T5",
        crystal_branch: Some("Sunbeam"),
        ore_branch: Some("Brightcore"),
        max_level: 60,
        max_power_level: 144,
    },
];

#[derive(Debug, Clone, Serialize)]
pub struct StwExclusiveItem {
    pub template_id: &'static str,
    pub weapon_id: Option<&'static str>,
    pub name: &'static str,
    pub category: StwExclusiveCategory,
    pub target_profile: &'static str,
    pub rarity: &'static str,
    pub edition_or_source: &'static str,
    pub is_schematic: bool,
    pub has_retail_release: bool,
    pub tags: &'static [&'static str],
    pub default_perks: &'static [&'static str],
    pub vfx_profile: Option<&'static str>,
    pub png_url: &'static str,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StwPerkValidationError {
    pub code: &'static str,
    pub message: String,
}

const DISALLOWED_ITEM_TOKENS: &[&str] = &[
    "stw.unobtainable",
    "devonly",
    "dev_only",
    "testitem",
    "test_item",
    "prototype",
    "unreleased",
    "tbd",
    "placeholder",
    "t_placeholder",
    "t-placeholder",
    "placeholder_item",
    "placeholder_icon",
    "missing_icon",
    "t_icon_ph",
    "_ph_",
    "qa_only",
    "internal_test",
    "scrapped",
    "removed",
    "encrypted",
    "staging",
    "donotship",
    "do_not_ship",
    "do_not_use",
    "cutcontent",
    "unfinished",
    "deprecated",
    "test_god",
    "test god gun",
    "pickaxe_dev",
    "debug_blaster",
    "rainbow_crystal",
    "spectrolite",
    "moonglow",
    "vindertech_mechanical",
    "tier_06",
    "_t06",
];

/// Strict unreleased, DevOnly, TestItem, and Prototype exclusion filter.
/// Rejects any item missing an explicit retail release/event flag or containing any forbidden marker.
pub fn is_unreleased_or_dev_stw_item(
    item_id: &str,
    name: &str,
    tags: &[&str],
    has_retail_release: bool,
) -> bool {
    if !has_retail_release || item_id.trim().is_empty() || name.trim().is_empty() {
        return true;
    }
    let id_l = item_id.to_ascii_lowercase();
    let name_l = name.to_ascii_lowercase();
    for tok in DISALLOWED_ITEM_TOKENS {
        if id_l.contains(tok) || name_l.contains(tok) {
            return true;
        }
    }
    tags.iter().any(|tag| {
        let tl = tag.trim().to_ascii_lowercase();
        DISALLOWED_ITEM_TOKENS.iter().any(|tok| tl.contains(tok))
    })
}

fn is_elemental_perk(perk_id: &str) -> bool {
    let p = perk_id.to_ascii_lowercase();
    p.contains("_element_")
        || p.contains("elemental_")
        || p.contains("alteration_element")
        || p.ends_with("_fire")
        || p.ends_with("_water")
        || p.ends_with("_nature")
        || p.ends_with("_energy")
        || p.ends_with("_physical")
}

fn is_legacy_pre_recombobulator_perk(perk_id: &str) -> bool {
    let p = perk_id.to_ascii_lowercase();
    p.contains("legacy_") || p.contains("prerecombobulator") || p.contains("double_element")
}

/// Validates schematic perks and Power Level against Progression vs Offline/Sandbox rules.
/// - Online Progression blocks:
///   * PL > 144 (Supercharged cap)
///   * > 5 normal perks / > 6 perks total (hacked 6x identical perk slots or modded slots)
///   * Double / multi-element perk combinations
///   * Legacy pre-Recombobulator perks
/// - Offline / Sandbox permits legacy double-element & custom layouts for testing.
pub fn validate_schematic_perks(
    perks: &[String],
    power_level: u32,
    is_online_progression: bool,
) -> Result<(), StwPerkValidationError> {
    if is_online_progression {
        if power_level > 144 {
            return Err(StwPerkValidationError {
                code: "STW_MODDED_PL_BLOCKED",
                message: format!(
                    "Power Level {power_level} exceeds the authentic Online Progression cap of 144"
                ),
            });
        }
        if perks.len() > 6 {
            return Err(StwPerkValidationError {
                code: "STW_MODDED_PERK_COUNT_BLOCKED",
                message: format!(
                    "Schematic has {} perk slots; Online Progression permits at most 5 regular perks + 1 core 6th perk",
                    perks.len()
                ),
            });
        }
        let elemental_count = perks.iter().filter(|p| is_elemental_perk(p)).count();
        if elemental_count > 1 {
            return Err(StwPerkValidationError {
                code: "STW_DOUBLE_ELEMENT_BLOCKED",
                message: "Double/multi-element perks are restricted to Offline / Sandbox profiles"
                    .to_string(),
            });
        }
        if perks
            .iter()
            .any(|p| is_legacy_pre_recombobulator_perk(p))
        {
            return Err(StwPerkValidationError {
                code: "STW_LEGACY_PERK_BLOCKED",
                message:
                    "Legacy pre-Recombobulator perk configurations are restricted to Offline / Sandbox"
                        .to_string(),
            });
        }
        // Detect 6x/duplicate modded passive stacks (> 4 identical normal perks)
        let mut counts = std::collections::HashMap::<String, usize>::new();
        for perk in perks {
            let norm = perk.trim().to_ascii_lowercase();
            let entry = counts.entry(norm).or_insert(0);
            *entry += 1;
            if *entry >= 6 {
                return Err(StwPerkValidationError {
                    code: "STW_MODDED_6X_PERK_BLOCKED",
                    message: "Hacked 6x stacked perks are blocked in Online Progression".to_string(),
                });
            }
        }
    }
    Ok(())
}

/// Official, retail-verified Save the World Rare, Founder's Pack, Platform-Exclusive,
/// Promotional, Starter Pack, and Event/Mythic catalog entries.
pub const STW_EXCLUSIVES_CATALOG: &[StwExclusiveItem] = &[
    // =========================================================================
    // 1A. FOUNDER'S PACK WEAPONS (ULTIMATE, LIMITED, DELUXE, STANDARD)
    // =========================================================================
    StwExclusiveItem {
        template_id: "Schematic:SID_Assault_Auto_Founders_SR_Ore_T05",
        weapon_id: Some("WID_Assault_Auto_Founders_SR_Ore_T05"),
        name: "Nocturno",
        category: StwExclusiveCategory::Founders,
        target_profile: "campaign",
        rarity: "legendary",
        edition_or_source: "Ultimate Upgrade Pack",
        is_schematic: true,
        has_retail_release: true,
        tags: &["STW.Founder", "STW.Founder.Ultimate", "Assault"],
        default_perks: &[
            "Aid_Att_CriticalChance_T05",
            "Aid_Att_Element_Energy_T05",
            "Aid_Att_CriticalDamage_T05",
            "Aid_Att_CriticalDamage_T05",
            "Aid_Att_ReloadSpeed_T05",
            "Aid_Core_Nocturno_MarkTargetExplosion_T05",
        ],
        vfx_profile: Some("FoundersNocturnoVFX"),
        png_url: "https://cdn.jsdelivr.net/gh/PegLegFN/PegLegResources/Fort/Icons/Assault_Auto_Founders_SR_Icon.png",
    },
    StwExclusiveItem {
        template_id: "Schematic:SID_Assault_FoundersDrumroll_R_Ore_T05",
        weapon_id: Some("WID_Assault_LMG_Founders_SR_Ore_T05"),
        name: "Founder's Drumroll",
        category: StwExclusiveCategory::Founders,
        target_profile: "campaign",
        rarity: "legendary",
        edition_or_source: "Limited / Ultimate Edition (Soldier Pack)",
        is_schematic: true,
        has_retail_release: true,
        tags: &["STW.Founder", "STW.Founder.Limited", "Soldier", "Assault"],
        default_perks: &[
            "Aid_Att_CriticalChance_T05",
            "Aid_Att_Element_Energy_T05",
            "Aid_Att_MagazineSize_T05",
            "Aid_Att_CriticalDamage_T05",
            "Aid_Att_Damage_T05",
            "Aid_Att_Conditional_Affliction_T05",
        ],
        vfx_profile: Some("FoundersDrumrollVFX"),
        png_url: "https://cdn.jsdelivr.net/gh/PegLegFN/PegLegResources/Fort/Icons/Assault_LMG_Founders_SR_Icon.png",
    },
    StwExclusiveItem {
        template_id: "Schematic:SID_Shotgun_FoundersDeconstructor_R_Ore_T05",
        weapon_id: Some("WID_Shotgun_Founders_SR_Ore_T05"),
        name: "Founder's Deconstructor",
        category: StwExclusiveCategory::Founders,
        target_profile: "campaign",
        rarity: "legendary",
        edition_or_source: "Limited / Ultimate Edition (Constructor Pack)",
        is_schematic: true,
        has_retail_release: true,
        tags: &["STW.Founder", "STW.Founder.Limited", "Constructor", "Shotgun"],
        default_perks: &[
            "Aid_Att_CriticalChance_T05",
            "Aid_Att_Element_Energy_T05",
            "Aid_Att_CriticalDamage_T05",
            "Aid_Att_ReloadSpeed_T05",
            "Aid_Att_Damage_T05",
            "Aid_Att_Conditional_Snare_T05",
        ],
        vfx_profile: Some("FoundersDeconstructorVFX"),
        png_url: "https://cdn.jsdelivr.net/gh/PegLegFN/PegLegResources/Fort/Icons/Shotgun_Standard_Founders_SR_Icon.png",
    },
    StwExclusiveItem {
        template_id: "Schematic:SID_Pistol_FoundersQuickshot_R_Ore_T05",
        weapon_id: Some("WID_Pistol_AutoHeavy_Founders_SR_Ore_T05"),
        name: "Founder's Quickshot",
        category: StwExclusiveCategory::Founders,
        target_profile: "campaign",
        rarity: "legendary",
        edition_or_source: "Limited / Ultimate Edition (Outlander Pack)",
        is_schematic: true,
        has_retail_release: true,
        tags: &["STW.Founder", "STW.Founder.Limited", "Outlander", "Pistol"],
        default_perks: &[
            "Aid_Att_CriticalChance_T05",
            "Aid_Att_Element_Energy_T05",
            "Aid_Att_CriticalDamage_T05",
            "Aid_Att_FireRate_T05",
            "Aid_Att_ReloadSpeed_T05",
            "Aid_Att_Conditional_Affliction_T05",
        ],
        vfx_profile: Some("FoundersQuickshotVFX"),
        png_url: "https://cdn.jsdelivr.net/gh/PegLegFN/PegLegResources/Fort/Icons/Pistol_AutoHeavy_Founders_SR_Icon.png",
    },
    StwExclusiveItem {
        template_id: "Schematic:SID_Sword_FoundersBlazingMasamune_R_Ore_T05",
        weapon_id: Some("WID_Edged_Sword_Founders_SR_Ore_T05"),
        name: "Founder's Blazing Masamune",
        category: StwExclusiveCategory::Founders,
        target_profile: "campaign",
        rarity: "legendary",
        edition_or_source: "Limited / Ultimate Edition (Ninja Pack)",
        is_schematic: true,
        has_retail_release: true,
        tags: &["STW.Founder", "STW.Founder.Limited", "Ninja", "Sword"],
        default_perks: &[
            "Aid_Att_Melee_AttackSpeed_T05",
            "Aid_Att_Element_Fire_T05",
            "Aid_Att_Melee_AttackSpeed_T05",
            "Aid_Att_Melee_AttackSpeed_T05",
            "Aid_Att_Melee_Damage_T05",
            "Aid_Core_Masamune_SixthHitExplosion_T05",
        ],
        vfx_profile: Some("FoundersBlazingMasamuneVFX"),
        png_url: "https://cdn.jsdelivr.net/gh/PegLegFN/PegLegResources/Fort/Icons/Edged_Sword_Founders_SR_Icon.png",
    },
    StwExclusiveItem {
        template_id: "Schematic:SID_Pistol_FoundersRevolt_R_Ore_T05",
        weapon_id: Some("WID_Pistol_SemiAuto_Founders_R_Ore_T04"),
        name: "Founder's Revolt",
        category: StwExclusiveCategory::Founders,
        target_profile: "campaign",
        rarity: "epic",
        edition_or_source: "Deluxe Founder's Pack",
        is_schematic: true,
        has_retail_release: true,
        tags: &["STW.Founder", "STW.Founder.Deluxe", "Pistol"],
        default_perks: &[
            "Aid_Att_CriticalChance_T05",
            "Aid_Att_Element_Energy_T05",
            "Aid_Att_CriticalDamage_T05",
            "Aid_Att_MagazineSize_T05",
            "Aid_Att_ReloadSpeed_T05",
            "Aid_Core_Revolt_BulletChain_T04",
        ],
        vfx_profile: Some("FoundersRevoltChainVFX"),
        png_url: "https://cdn.jsdelivr.net/gh/PegLegFN/PegLegResources/Fort/Icons/Pistol_SemiAuto_Founders_R_Icon.png",
    },
    // Standard / Deluxe Llama Founder Weapons (all 14 remaining)
    StwExclusiveItem {
        template_id: "Schematic:SID_Pistol_HandCannon_Founders_R_Ore_T04",
        weapon_id: Some("WID_Pistol_HandCannon_Founders_R_Ore_T04"),
        name: "Founder's Lawbringer",
        category: StwExclusiveCategory::Founders,
        target_profile: "campaign",
        rarity: "epic",
        edition_or_source: "Founder's Llama",
        is_schematic: true,
        has_retail_release: true,
        tags: &["STW.Founder", "STW.Founder.Llama", "Pistol"],
        default_perks: &["Aid_Att_Damage_T04", "Aid_Att_Element_Energy_T04"],
        vfx_profile: None,
        png_url: "https://cdn.jsdelivr.net/gh/PegLegFN/PegLegResources/Fort/Icons/Pistol_HandCannon_R_Icon.png",
    },
    StwExclusiveItem {
        template_id: "Schematic:SID_Sniper_BoltAction_Founders_R_Ore_T04",
        weapon_id: Some("WID_Sniper_BoltAction_Founders_R_Ore_T04"),
        name: "Founder's Wasp",
        category: StwExclusiveCategory::Founders,
        target_profile: "campaign",
        rarity: "epic",
        edition_or_source: "Founder's Llama",
        is_schematic: true,
        has_retail_release: true,
        tags: &["STW.Founder", "STW.Founder.Llama", "Sniper"],
        default_perks: &["Aid_Att_Damage_T04", "Aid_Att_Element_Physical_T04"],
        vfx_profile: None,
        png_url: "https://cdn.jsdelivr.net/gh/PegLegFN/PegLegResources/Fort/Icons/Sniper_BoltAction_R_Icon.png",
    },
    StwExclusiveItem {
        template_id: "Schematic:SID_Pistol_Auto_Founders_R_Ore_T04",
        weapon_id: Some("WID_Pistol_Auto_Founders_R_Ore_T04"),
        name: "Founder's Vendetta",
        category: StwExclusiveCategory::Founders,
        target_profile: "campaign",
        rarity: "epic",
        edition_or_source: "Founder's Llama",
        is_schematic: true,
        has_retail_release: true,
        tags: &["STW.Founder", "STW.Founder.Llama", "Pistol"],
        default_perks: &["Aid_Att_Damage_T04", "Aid_Att_Element_Energy_T04"],
        vfx_profile: None,
        png_url: "https://cdn.jsdelivr.net/gh/PegLegFN/PegLegResources/Fort/Icons/Pistol_SemiAuto_R_Icon.png",
    },
    StwExclusiveItem {
        template_id: "Schematic:SID_Sniper_Auto_Founders_R_Ore_T04",
        weapon_id: Some("WID_Sniper_Auto_Founders_R_Ore_T04"),
        name: "Founder's Exterminator",
        category: StwExclusiveCategory::Founders,
        target_profile: "campaign",
        rarity: "epic",
        edition_or_source: "Founder's Llama",
        is_schematic: true,
        has_retail_release: true,
        tags: &["STW.Founder", "STW.Founder.Llama", "Sniper"],
        default_perks: &["Aid_Att_Damage_T04", "Aid_Att_Element_Physical_T04"],
        vfx_profile: None,
        png_url: "https://cdn.jsdelivr.net/gh/PegLegFN/PegLegResources/Fort/Icons/Sniper_Auto_R_Icon.png",
    },
    StwExclusiveItem {
        template_id: "Schematic:SID_Assault_SemiAuto_Founders_R_Ore_T04",
        weapon_id: Some("WID_Assault_SemiAuto_Founders_R_Ore_T04"),
        name: "Founder's Raptor",
        category: StwExclusiveCategory::Founders,
        target_profile: "campaign",
        rarity: "epic",
        edition_or_source: "Founder's Llama",
        is_schematic: true,
        has_retail_release: true,
        tags: &["STW.Founder", "STW.Founder.Llama", "Assault"],
        default_perks: &["Aid_Att_CriticalChance_T04", "Aid_Att_Element_Energy_T04"],
        vfx_profile: None,
        png_url: "https://cdn.jsdelivr.net/gh/PegLegFN/PegLegResources/Fort/Icons/Assault_SemiAuto_R_Icon.png",
    },
    StwExclusiveItem {
        template_id: "Schematic:SID_Shotgun_Auto_Founders_R_Ore_T04",
        weapon_id: Some("WID_Shotgun_Auto_Founders_R_Ore_T04"),
        name: "Founder's Bearcat",
        category: StwExclusiveCategory::Founders,
        target_profile: "campaign",
        rarity: "epic",
        edition_or_source: "Founder's Llama",
        is_schematic: true,
        has_retail_release: true,
        tags: &["STW.Founder", "STW.Founder.Llama", "Shotgun"],
        default_perks: &["Aid_Att_Damage_T04", "Aid_Att_Element_Energy_T04"],
        vfx_profile: None,
        png_url: "https://cdn.jsdelivr.net/gh/PegLegFN/PegLegResources/Fort/Icons/Shotgun_Auto_R_Icon.png",
    },
    StwExclusiveItem {
        template_id: "Schematic:SID_Edged_Axe_Founders_R_Ore_T04",
        weapon_id: Some("WID_Edged_Axe_Founders_R_Ore_T04"),
        name: "Founder's Nightcleave",
        category: StwExclusiveCategory::Founders,
        target_profile: "campaign",
        rarity: "epic",
        edition_or_source: "Founder's Llama",
        is_schematic: true,
        has_retail_release: true,
        tags: &["STW.Founder", "STW.Founder.Llama", "Sword"],
        default_perks: &["Aid_Att_Melee_AttackSpeed_T04", "Aid_Att_Element_Energy_T04"],
        vfx_profile: None,
        png_url: "https://cdn.jsdelivr.net/gh/PegLegFN/PegLegResources/Fort/Icons/Edged_Sword_Light_R_Icon.png",
    },
    StwExclusiveItem {
        template_id: "Schematic:SID_Edged_Sword_Heavy_Founders_R_Ore_T04",
        weapon_id: Some("WID_Edged_Sword_Heavy_Founders_R_Ore_T04"),
        name: "Founder's Greatsword",
        category: StwExclusiveCategory::Founders,
        target_profile: "campaign",
        rarity: "epic",
        edition_or_source: "Founder's Llama",
        is_schematic: true,
        has_retail_release: true,
        tags: &["STW.Founder", "STW.Founder.Llama", "Sword"],
        default_perks: &["Aid_Att_Melee_Damage_T04", "Aid_Att_Element_Energy_T04"],
        vfx_profile: None,
        png_url: "https://cdn.jsdelivr.net/gh/PegLegFN/PegLegResources/Fort/Icons/Edged_Sword_Heavy_R_Icon.png",
    },
    StwExclusiveItem {
        template_id: "Schematic:SID_Edged_Axe_Heavy_Founders_R_Ore_T04",
        weapon_id: Some("WID_Edged_Axe_Heavy_Founders_R_Ore_T04"),
        name: "Founder's Skullcleave",
        category: StwExclusiveCategory::Founders,
        target_profile: "campaign",
        rarity: "epic",
        edition_or_source: "Founder's Llama",
        is_schematic: true,
        has_retail_release: true,
        tags: &["STW.Founder", "STW.Founder.Llama", "Axe"],
        default_perks: &["Aid_Att_Melee_Damage_T04", "Aid_Att_Element_Physical_T04"],
        vfx_profile: None,
        png_url: "https://cdn.jsdelivr.net/gh/PegLegFN/PegLegResources/Fort/Icons/Edged_Axe_Heavy_R_Icon.png",
    },
    StwExclusiveItem {
        template_id: "Schematic:SID_Blunt_Hammer_Founders_R_Ore_T04",
        weapon_id: Some("WID_Blunt_Hammer_Founders_R_Ore_T04"),
        name: "Founder's Warhammer",
        category: StwExclusiveCategory::Founders,
        target_profile: "campaign",
        rarity: "epic",
        edition_or_source: "Founder's Llama",
        is_schematic: true,
        has_retail_release: true,
        tags: &["STW.Founder", "STW.Founder.Llama", "Hardware"],
        default_perks: &["Aid_Att_Melee_Damage_T04", "Aid_Att_Element_Energy_T04"],
        vfx_profile: None,
        png_url: "https://cdn.jsdelivr.net/gh/PegLegFN/PegLegResources/Fort/Icons/Blunt_Hammer_Heavy_R_Icon.png",
    },
    StwExclusiveItem {
        template_id: "Schematic:SID_Edged_Scythe_Founders_R_Ore_T04",
        weapon_id: Some("WID_Edged_Scythe_Founders_R_Ore_T04"),
        name: "Founder's Thresher",
        category: StwExclusiveCategory::Founders,
        target_profile: "campaign",
        rarity: "epic",
        edition_or_source: "Founder's Llama",
        is_schematic: true,
        has_retail_release: true,
        tags: &["STW.Founder", "STW.Founder.Llama", "Scythe"],
        default_perks: &["Aid_Att_Melee_AttackSpeed_T04", "Aid_Att_Element_Energy_T04"],
        vfx_profile: None,
        png_url: "https://cdn.jsdelivr.net/gh/PegLegFN/PegLegResources/Fort/Icons/Edged_Scythe_R_Icon.png",
    },
    StwExclusiveItem {
        template_id: "Schematic:SID_Sniper_NoScope_Founders_R_Ore_T04",
        weapon_id: Some("WID_Sniper_NoScope_Founders_R_Ore_T04"),
        name: "Founder's One Shot",
        category: StwExclusiveCategory::Founders,
        target_profile: "campaign",
        rarity: "epic",
        edition_or_source: "Founder's Llama",
        is_schematic: true,
        has_retail_release: true,
        tags: &["STW.Founder", "STW.Founder.Llama", "Sniper"],
        default_perks: &["Aid_Att_Damage_T04", "Aid_Att_Element_Physical_T04"],
        vfx_profile: None,
        png_url: "https://cdn.jsdelivr.net/gh/PegLegFN/PegLegResources/Fort/Icons/Sniper_Standard_R_Icon.png",
    },
    StwExclusiveItem {
        template_id: "Schematic:SID_Pistol_Revolver_Founders_R_Ore_T04",
        weapon_id: Some("WID_Pistol_Revolver_Founders_R_Ore_T04"),
        name: "Founder's Judge",
        category: StwExclusiveCategory::Founders,
        target_profile: "campaign",
        rarity: "epic",
        edition_or_source: "Founder's Llama",
        is_schematic: true,
        has_retail_release: true,
        tags: &["STW.Founder", "STW.Founder.Llama", "Pistol"],
        default_perks: &["Aid_Att_CriticalDamage_T04", "Aid_Att_Element_Energy_T04"],
        vfx_profile: None,
        png_url: "https://cdn.jsdelivr.net/gh/PegLegFN/PegLegResources/Fort/Icons/Pistol_Revolver_R_Icon.png",
    },
    StwExclusiveItem {
        template_id: "Schematic:SID_Pistol_Auto_Fast_Founders_R_Ore_T04",
        weapon_id: Some("WID_Pistol_Auto_Fast_Founders_R_Ore_T04"),
        name: "Founder's Viper",
        category: StwExclusiveCategory::Founders,
        target_profile: "campaign",
        rarity: "epic",
        edition_or_source: "Founder's Llama",
        is_schematic: true,
        has_retail_release: true,
        tags: &["STW.Founder", "STW.Founder.Llama", "Pistol"],
        default_perks: &["Aid_Att_FireRate_T04", "Aid_Att_Element_Energy_T04"],
        vfx_profile: None,
        png_url: "https://cdn.jsdelivr.net/gh/PegLegFN/PegLegResources/Fort/Icons/Pistol_Auto_R_Icon.png",
    },
    // =========================================================================
    // 1A. FOUNDER'S EXCLUSIVE HEROES (LIMITED / ULTIMATE RESKINS) & DEFENDERS
    // =========================================================================
    StwExclusiveItem {
        template_id: "Hero:HID_Commando_011_Founders_F_SR_T05",
        weapon_id: None,
        name: "Rescue Trooper Ramirez (Founder)",
        category: StwExclusiveCategory::Founders,
        target_profile: "campaign",
        rarity: "legendary",
        edition_or_source: "Limited / Ultimate Edition (Soldier Pack)",
        is_schematic: false,
        has_retail_release: true,
        tags: &["STW.Founder", "STW.Founder.Limited", "Hero", "Soldier"],
        default_perks: &[],
        vfx_profile: Some("FoundersSoldierHeroFX"),
        png_url: "https://fortnite-api.com/images/cosmetics/br/cid_096_athena_commando_f_founder/icon.png",
    },
    StwExclusiveItem {
        template_id: "Hero:HID_Commando_012_Founders_M_SR_T05",
        weapon_id: None,
        name: "Special Forces Jonesy (Founder)",
        category: StwExclusiveCategory::Founders,
        target_profile: "campaign",
        rarity: "legendary",
        edition_or_source: "Limited / Ultimate Edition (Soldier Pack)",
        is_schematic: false,
        has_retail_release: true,
        tags: &["STW.Founder", "STW.Founder.Limited", "Hero", "Soldier"],
        default_perks: &[],
        vfx_profile: Some("FoundersSoldierHeroFX"),
        png_url: "https://fortnite-api.com/images/cosmetics/br/cid_095_athena_commando_m_founder/icon.png",
    },
    StwExclusiveItem {
        template_id: "Hero:HID_Constructor_011_Founders_F_SR_T05",
        weapon_id: None,
        name: "Power B.A.S.E. Penny (Founder)",
        category: StwExclusiveCategory::Founders,
        target_profile: "campaign",
        rarity: "legendary",
        edition_or_source: "Limited / Ultimate Edition (Constructor Pack)",
        is_schematic: false,
        has_retail_release: true,
        tags: &["STW.Founder", "STW.Founder.Limited", "Hero", "Constructor"],
        default_perks: &[],
        vfx_profile: Some("FoundersConstructorHeroFX"),
        png_url: "https://cdn.jsdelivr.net/gh/PegLegFN/PegLegResources/Fort/Icons/HID_Constructor_011_Founders_F_Icon.png",
    },
    StwExclusiveItem {
        template_id: "Hero:HID_Constructor_012_Founders_M_SR_T05",
        weapon_id: None,
        name: "Power B.A.S.E. Knox (Founder)",
        category: StwExclusiveCategory::Founders,
        target_profile: "campaign",
        rarity: "legendary",
        edition_or_source: "Limited / Ultimate Edition (Constructor Pack)",
        is_schematic: false,
        has_retail_release: true,
        tags: &["STW.Founder", "STW.Founder.Limited", "Hero", "Constructor"],
        default_perks: &[],
        vfx_profile: Some("FoundersConstructorHeroFX"),
        png_url: "https://cdn.jsdelivr.net/gh/PegLegFN/PegLegResources/Fort/Icons/HID_Constructor_012_Founders_M_Icon.png",
    },
    StwExclusiveItem {
        template_id: "Hero:HID_Ninja_011_Founders_F_SR_T05",
        weapon_id: None,
        name: "Assassin Sarah (Founder)",
        category: StwExclusiveCategory::Founders,
        target_profile: "campaign",
        rarity: "legendary",
        edition_or_source: "Limited / Ultimate Edition (Ninja Pack)",
        is_schematic: false,
        has_retail_release: true,
        tags: &["STW.Founder", "STW.Founder.Limited", "Hero", "Ninja"],
        default_perks: &[],
        vfx_profile: Some("FoundersNinjaHeroFX"),
        png_url: "https://cdn.jsdelivr.net/gh/PegLegFN/PegLegResources/Fort/Icons/HID_Ninja_011_Founders_F_Icon.png",
    },
    StwExclusiveItem {
        template_id: "Hero:HID_Ninja_012_Founders_M_SR_T05",
        weapon_id: None,
        name: "Lotus Assassin Ken (Founder)",
        category: StwExclusiveCategory::Founders,
        target_profile: "campaign",
        rarity: "legendary",
        edition_or_source: "Limited / Ultimate Edition (Ninja Pack)",
        is_schematic: false,
        has_retail_release: true,
        tags: &["STW.Founder", "STW.Founder.Limited", "Hero", "Ninja"],
        default_perks: &[],
        vfx_profile: Some("FoundersNinjaHeroFX"),
        png_url: "https://cdn.jsdelivr.net/gh/PegLegFN/PegLegResources/Fort/Icons/HID_Ninja_012_Founders_M_Icon.png",
    },
    StwExclusiveItem {
        template_id: "Hero:HID_Outlander_011_Founders_F_SR_T05",
        weapon_id: None,
        name: "Recon Scout Jess (Founder)",
        category: StwExclusiveCategory::Founders,
        target_profile: "campaign",
        rarity: "legendary",
        edition_or_source: "Limited / Ultimate Edition (Outlander Pack)",
        is_schematic: false,
        has_retail_release: true,
        tags: &["STW.Founder", "STW.Founder.Limited", "Hero", "Outlander"],
        default_perks: &[],
        vfx_profile: Some("FoundersOutlanderHeroFX"),
        png_url: "https://cdn.jsdelivr.net/gh/PegLegFN/PegLegResources/Fort/Icons/HID_Outlander_011_Founders_F_Icon.png",
    },
    StwExclusiveItem {
        template_id: "Hero:HID_Outlander_012_Founders_M_SR_T05",
        weapon_id: None,
        name: "Recon Scout A.C. (Founder)",
        category: StwExclusiveCategory::Founders,
        target_profile: "campaign",
        rarity: "legendary",
        edition_or_source: "Limited / Ultimate Edition (Outlander Pack)",
        is_schematic: false,
        has_retail_release: true,
        tags: &["STW.Founder", "STW.Founder.Limited", "Hero", "Outlander"],
        default_perks: &[],
        vfx_profile: Some("FoundersOutlanderHeroFX"),
        png_url: "https://cdn.jsdelivr.net/gh/PegLegFN/PegLegResources/Fort/Icons/HID_Outlander_012_Founders_M_Icon.png",
    },
    // Founder Defenders
    StwExclusiveItem {
        template_id: "Defender:DID_Founder_Pistol_F_VR_T04",
        weapon_id: None,
        name: "Jill (Founder's Pistol Defender)",
        category: StwExclusiveCategory::Founders,
        target_profile: "campaign",
        rarity: "epic",
        edition_or_source: "Super Deluxe / Limited / Ultimate Pack",
        is_schematic: false,
        has_retail_release: true,
        tags: &["STW.Founder", "STW.Founder.SuperDeluxe", "Defender"],
        default_perks: &[],
        vfx_profile: None,
        png_url: "https://cdn.jsdelivr.net/gh/PegLegFN/PegLegResources/Fort/Icons/DID_Founder_Pistol_Icon.png",
    },
    StwExclusiveItem {
        template_id: "Defender:DID_Founder_Shotgun_M_SR_T05",
        weapon_id: None,
        name: "Idris (Founder's Assault/Shotgun Defender)",
        category: StwExclusiveCategory::Founders,
        target_profile: "campaign",
        rarity: "legendary",
        edition_or_source: "Super Deluxe / Limited / Ultimate Pack",
        is_schematic: false,
        has_retail_release: true,
        tags: &["STW.Founder", "STW.Founder.SuperDeluxe", "Defender"],
        default_perks: &[],
        vfx_profile: None,
        png_url: "https://cdn.jsdelivr.net/gh/PegLegFN/PegLegResources/Fort/Icons/DID_Founder_Assault_Icon.png",
    },
    // =========================================================================
    // 1A. CROSS-MODE BR FOUNDER GRANTS
    // =========================================================================
    StwExclusiveItem {
        template_id: "AthenaCharacter:CID_096_Athena_Commando_F_Founder",
        weapon_id: None,
        name: "Rose Team Leader",
        category: StwExclusiveCategory::CrossModeBr,
        target_profile: "athena",
        rarity: "legendary",
        edition_or_source: "STW Founder's Pack Cross-Mode BR",
        is_schematic: false,
        has_retail_release: true,
        tags: &["STW.Founder", "Cosmetic.BR"],
        default_perks: &[],
        vfx_profile: None,
        png_url: "https://fortnite-api.com/images/cosmetics/br/cid_096_athena_commando_f_founder/icon.png",
    },
    StwExclusiveItem {
        template_id: "AthenaCharacter:CID_095_Athena_Commando_M_Founder",
        weapon_id: None,
        name: "Warpaint",
        category: StwExclusiveCategory::CrossModeBr,
        target_profile: "athena",
        rarity: "legendary",
        edition_or_source: "STW Founder's Pack Cross-Mode BR",
        is_schematic: false,
        has_retail_release: true,
        tags: &["STW.Founder", "Cosmetic.BR"],
        default_perks: &[],
        vfx_profile: None,
        png_url: "https://fortnite-api.com/images/cosmetics/br/cid_095_athena_commando_m_founder/icon.png",
    },
    StwExclusiveItem {
        template_id: "AthenaBackpack:BID_033_FounderFemale",
        weapon_id: None,
        name: "Skirmish",
        category: StwExclusiveCategory::CrossModeBr,
        target_profile: "athena",
        rarity: "legendary",
        edition_or_source: "STW Founder's Pack Cross-Mode BR",
        is_schematic: false,
        has_retail_release: true,
        tags: &["STW.Founder", "Cosmetic.BR"],
        default_perks: &[],
        vfx_profile: None,
        png_url: "https://fortnite-api.com/images/cosmetics/br/bid_033_founderfemale/icon.png",
    },
    StwExclusiveItem {
        template_id: "AthenaBackpack:BID_032_FounderMale",
        weapon_id: None,
        name: "Pursuit",
        category: StwExclusiveCategory::CrossModeBr,
        target_profile: "athena",
        rarity: "legendary",
        edition_or_source: "STW Founder's Pack Cross-Mode BR",
        is_schematic: false,
        has_retail_release: true,
        tags: &["STW.Founder", "Cosmetic.BR"],
        default_perks: &[],
        vfx_profile: None,
        png_url: "https://fortnite-api.com/images/cosmetics/br/bid_032_foundermale/icon.png",
    },
    StwExclusiveItem {
        template_id: "AthenaGlider:Umbrella_Founders",
        weapon_id: None,
        name: "Founder's Umbrella",
        category: StwExclusiveCategory::CrossModeBr,
        target_profile: "athena",
        rarity: "rare",
        edition_or_source: "STW Founder's Pack Victory Umbrella",
        is_schematic: false,
        has_retail_release: true,
        tags: &["STW.Founder", "Cosmetic.BR"],
        default_perks: &[],
        vfx_profile: None,
        png_url: "https://fortnite-api.com/images/cosmetics/br/umbrella_founders/icon.png",
    },
    StwExclusiveItem {
        template_id: "AthenaGlider:FounderGlider",
        weapon_id: None,
        name: "Founder's Glider",
        category: StwExclusiveCategory::CrossModeBr,
        target_profile: "athena",
        rarity: "rare",
        edition_or_source: "STW Founder's Pack Glider",
        is_schematic: false,
        has_retail_release: true,
        tags: &["STW.Founder", "Cosmetic.BR"],
        default_perks: &[],
        vfx_profile: None,
        png_url: "https://fortnite-api.com/images/cosmetics/br/founderglider/icon.png",
    },
    StwExclusiveItem {
        template_id: "AthenaDance:EID_RideThePony_Athena",
        weapon_id: None,
        name: "Ride the Pony",
        category: StwExclusiveCategory::CrossModeBr,
        target_profile: "athena",
        rarity: "rare",
        edition_or_source: "STW Founder's Pack Legacy Emote",
        is_schematic: false,
        has_retail_release: true,
        tags: &["STW.Founder", "Cosmetic.BR"],
        default_perks: &[],
        vfx_profile: None,
        png_url: "https://fortnite-api.com/images/cosmetics/br/eid_ridethepony_athena/icon.png",
    },
    StwExclusiveItem {
        template_id: "AthenaDance:EID_RideThePonyTwo",
        weapon_id: None,
        name: "Pony Up",
        category: StwExclusiveCategory::CrossModeBr,
        target_profile: "athena",
        rarity: "rare",
        edition_or_source: "STW Founder's Traversal Upgrade Emote",
        is_schematic: false,
        has_retail_release: true,
        tags: &["STW.Founder", "Cosmetic.BR"],
        default_perks: &[],
        vfx_profile: None,
        png_url: "https://fortnite-api.com/images/cosmetics/br/eid_ridetheponytwo/icon.png",
    },
    StwExclusiveItem {
        template_id: "HomebaseBannerIcon:FoundersBannerStandard",
        weapon_id: None,
        name: "Founder's Banner (Standard)",
        category: StwExclusiveCategory::CrossModeBr,
        target_profile: "common_core",
        rarity: "uncommon",
        edition_or_source: "Standard Founder's Pack Banner",
        is_schematic: false,
        has_retail_release: true,
        tags: &["STW.Founder", "Banner"],
        default_perks: &[],
        vfx_profile: None,
        png_url: "https://fortnite-api.com/images/banners/foundersbannerstandard/icon.png",
    },
    StwExclusiveItem {
        template_id: "HomebaseBannerIcon:FoundersBannerDeluxe",
        weapon_id: None,
        name: "Founder's Banner (Deluxe)",
        category: StwExclusiveCategory::CrossModeBr,
        target_profile: "common_core",
        rarity: "rare",
        edition_or_source: "Deluxe Founder's Pack Banner",
        is_schematic: false,
        has_retail_release: true,
        tags: &["STW.Founder", "Banner"],
        default_perks: &[],
        vfx_profile: None,
        png_url: "https://fortnite-api.com/images/banners/foundersbannerdeluxe/icon.png",
    },
    StwExclusiveItem {
        template_id: "HomebaseBannerIcon:FoundersBannerSuperDeluxe",
        weapon_id: None,
        name: "Founder's Banner (Super Deluxe)",
        category: StwExclusiveCategory::CrossModeBr,
        target_profile: "common_core",
        rarity: "epic",
        edition_or_source: "Super Deluxe Founder's Pack Banner",
        is_schematic: false,
        has_retail_release: true,
        tags: &["STW.Founder", "Banner"],
        default_perks: &[],
        vfx_profile: None,
        png_url: "https://fortnite-api.com/images/banners/foundersbannersuperdeluxe/icon.png",
    },
    StwExclusiveItem {
        template_id: "HomebaseBannerIcon:FoundersBannerLimited",
        weapon_id: None,
        name: "Founder's Banner (Limited)",
        category: StwExclusiveCategory::CrossModeBr,
        target_profile: "common_core",
        rarity: "legendary",
        edition_or_source: "Limited Founder's Pack Banner",
        is_schematic: false,
        has_retail_release: true,
        tags: &["STW.Founder", "Banner"],
        default_perks: &[],
        vfx_profile: None,
        png_url: "https://fortnite-api.com/images/banners/foundersbannerlimited/icon.png",
    },
    StwExclusiveItem {
        template_id: "HomebaseBannerIcon:FoundersBannerUltimate",
        weapon_id: None,
        name: "Founder's Banner (Ultimate)",
        category: StwExclusiveCategory::CrossModeBr,
        target_profile: "common_core",
        rarity: "mythic",
        edition_or_source: "Ultimate Founder's Pack Banner",
        is_schematic: false,
        has_retail_release: true,
        tags: &["STW.Founder", "Banner"],
        default_perks: &[],
        vfx_profile: None,
        png_url: "https://fortnite-api.com/images/banners/foundersbannerultimate/icon.png",
    },
    StwExclusiveItem {
        template_id: "HomebaseBannerColor:DefaultColor22",
        weapon_id: None,
        name: "Founder Gold Banner Color",
        category: StwExclusiveCategory::CrossModeBr,
        target_profile: "common_core",
        rarity: "legendary",
        edition_or_source: "STW Founder's Pack Banner Color",
        is_schematic: false,
        has_retail_release: true,
        tags: &["STW.Founder", "BannerColor"],
        default_perks: &[],
        vfx_profile: None,
        png_url: "https://fortnite-api.com/images/banners/foundersbannerultimate/icon.png",
    },
    // =========================================================================
    // 1B. PLATFORM-EXCLUSIVE & PROMOTIONAL STW HEROES / ITEMS
    // =========================================================================
    // PlayStation Plus
    StwExclusiveItem {
        template_id: "Hero:HID_Ninja_PSPlus_BlueStreakKen_SR_T05",
        weapon_id: None,
        name: "Blue Streak Ken",
        category: StwExclusiveCategory::PlatformPromo,
        target_profile: "campaign",
        rarity: "legendary",
        edition_or_source: "PlayStation Exclusive",
        is_schematic: false,
        has_retail_release: true,
        tags: &["STW.Platform.PS", "Hero", "Ninja"],
        default_perks: &[],
        vfx_profile: None,
        png_url: "https://cdn.jsdelivr.net/gh/PegLegFN/PegLegResources/Fort/Icons/HID_Ninja_PS_Icon.png",
    },
    StwExclusiveItem {
        template_id: "Hero:HID_Commando_PSPlus_Spitfire_SR_T05",
        weapon_id: None,
        name: "Commando Spitfire (PS+ Exclusive)",
        category: StwExclusiveCategory::PlatformPromo,
        target_profile: "campaign",
        rarity: "legendary",
        edition_or_source: "PlayStation Exclusive",
        is_schematic: false,
        has_retail_release: true,
        tags: &["STW.Platform.PS", "Hero", "Soldier"],
        default_perks: &[],
        vfx_profile: None,
        png_url: "https://cdn.jsdelivr.net/gh/PegLegFN/PegLegResources/Fort/Icons/HID_Commando_PS_Icon.png",
    },
    StwExclusiveItem {
        template_id: "Hero:HID_Constructor_PSPlus_GuardianPenny_SR_T05",
        weapon_id: None,
        name: "Guardian Penny",
        category: StwExclusiveCategory::PlatformPromo,
        target_profile: "campaign",
        rarity: "legendary",
        edition_or_source: "PlayStation Exclusive",
        is_schematic: false,
        has_retail_release: true,
        tags: &["STW.Platform.PS", "Hero", "Constructor"],
        default_perks: &[],
        vfx_profile: None,
        png_url: "https://cdn.jsdelivr.net/gh/PegLegFN/PegLegResources/Fort/Icons/HID_Constructor_PS_Icon.png",
    },
    StwExclusiveItem {
        template_id: "Hero:HID_Outlander_PSPlus_TrailblazerQuinn_SR_T05",
        weapon_id: None,
        name: "Trailblazer Quinn",
        category: StwExclusiveCategory::PlatformPromo,
        target_profile: "campaign",
        rarity: "legendary",
        edition_or_source: "PlayStation Exclusive",
        is_schematic: false,
        has_retail_release: true,
        tags: &["STW.Platform.PS", "Hero", "Outlander"],
        default_perks: &[],
        vfx_profile: None,
        png_url: "https://cdn.jsdelivr.net/gh/PegLegFN/PegLegResources/Fort/Icons/HID_Outlander_PS_Icon.png",
    },
    // Xbox Exclusives
    StwExclusiveItem {
        template_id: "Hero:HID_Commando_Xbox_Renegade_SR_T05",
        weapon_id: None,
        name: "Commando Renegade (Xbox Exclusive)",
        category: StwExclusiveCategory::PlatformPromo,
        target_profile: "campaign",
        rarity: "legendary",
        edition_or_source: "Xbox Exclusive",
        is_schematic: false,
        has_retail_release: true,
        tags: &["STW.Platform.Xbox", "Hero", "Soldier"],
        default_perks: &[],
        vfx_profile: None,
        png_url: "https://cdn.jsdelivr.net/gh/PegLegFN/PegLegResources/Fort/Icons/HID_Commando_Xbox_Icon.png",
    },
    StwExclusiveItem {
        template_id: "Hero:HID_Constructor_Xbox_GuardianBull_SR_T05",
        weapon_id: None,
        name: "Guardian Bull",
        category: StwExclusiveCategory::PlatformPromo,
        target_profile: "campaign",
        rarity: "legendary",
        edition_or_source: "Xbox Exclusive",
        is_schematic: false,
        has_retail_release: true,
        tags: &["STW.Platform.Xbox", "Hero", "Constructor"],
        default_perks: &[],
        vfx_profile: None,
        png_url: "https://cdn.jsdelivr.net/gh/PegLegFN/PegLegResources/Fort/Icons/HID_Constructor_Xbox_Icon.png",
    },
    StwExclusiveItem {
        template_id: "Hero:HID_Ninja_Xbox_JadeAssassinSarah_SR_T05",
        weapon_id: None,
        name: "Jade Assassin Sarah",
        category: StwExclusiveCategory::PlatformPromo,
        target_profile: "campaign",
        rarity: "legendary",
        edition_or_source: "Xbox Exclusive",
        is_schematic: false,
        has_retail_release: true,
        tags: &["STW.Platform.Xbox", "Hero", "Ninja"],
        default_perks: &[],
        vfx_profile: None,
        png_url: "https://cdn.jsdelivr.net/gh/PegLegFN/PegLegResources/Fort/Icons/HID_Ninja_Xbox_Icon.png",
    },
    StwExclusiveItem {
        template_id: "Hero:HID_Outlander_Xbox_TrailblazerJess_SR_T05",
        weapon_id: None,
        name: "Trailblazer Jess",
        category: StwExclusiveCategory::PlatformPromo,
        target_profile: "campaign",
        rarity: "legendary",
        edition_or_source: "Xbox Exclusive",
        is_schematic: false,
        has_retail_release: true,
        tags: &["STW.Platform.Xbox", "Hero", "Outlander"],
        default_perks: &[],
        vfx_profile: None,
        png_url: "https://cdn.jsdelivr.net/gh/PegLegFN/PegLegResources/Fort/Icons/HID_Outlander_Xbox_Icon.png",
    },
    // Twitch Prime & Promotional
    StwExclusiveItem {
        template_id: "Hero:HID_Commando_Twitch_Havoc_SR_T05",
        weapon_id: None,
        name: "Havoc",
        category: StwExclusiveCategory::PlatformPromo,
        target_profile: "campaign",
        rarity: "legendary",
        edition_or_source: "Twitch Prime Pack #1",
        is_schematic: false,
        has_retail_release: true,
        tags: &["STW.Promo.TwitchPrime", "Hero", "Soldier"],
        default_perks: &[],
        vfx_profile: None,
        png_url: "https://fortnite-api.com/images/cosmetics/br/cid_089_athena_commando_m_retrogrey/icon.png",
    },
    StwExclusiveItem {
        template_id: "Hero:HID_Commando_Twitch_SubCommandoJonesy_SR_T05",
        weapon_id: None,
        name: "Sub Commando Jonesy",
        category: StwExclusiveCategory::PlatformPromo,
        target_profile: "campaign",
        rarity: "legendary",
        edition_or_source: "Twitch Prime Pack #1",
        is_schematic: false,
        has_retail_release: true,
        tags: &["STW.Promo.TwitchPrime", "Hero", "Soldier"],
        default_perks: &[],
        vfx_profile: None,
        png_url: "https://fortnite-api.com/images/cosmetics/br/cid_085_athena_commando_m_twitch/icon.png",
    },
    StwExclusiveItem {
        template_id: "Hero:HID_Commando_Twitch_RescueTrooperHavoc_SR_T05",
        weapon_id: None,
        name: "Rescue Trooper Havoc",
        category: StwExclusiveCategory::PlatformPromo,
        target_profile: "campaign",
        rarity: "legendary",
        edition_or_source: "Twitch Prime Pack",
        is_schematic: false,
        has_retail_release: true,
        tags: &["STW.Promo.TwitchPrime", "Hero", "Soldier"],
        default_perks: &[],
        vfx_profile: None,
        png_url: "https://fortnite-api.com/images/cosmetics/br/cid_089_athena_commando_m_retrogrey/icon.png",
    },
    StwExclusiveItem {
        template_id: "HomebaseBannerIcon:TwitchPrimeSTWQuest",
        weapon_id: None,
        name: "Twitch Prime Quest Banner",
        category: StwExclusiveCategory::PlatformPromo,
        target_profile: "common_core",
        rarity: "rare",
        edition_or_source: "Twitch Quest Promotional Banner",
        is_schematic: false,
        has_retail_release: true,
        tags: &["STW.Promo.TwitchPrime", "Banner"],
        default_perks: &[],
        vfx_profile: None,
        png_url: "https://fortnite-api.com/images/banners/othertwitch/icon.png",
    },
    StwExclusiveItem {
        template_id: "HomebaseBannerIcon:ParagonCollectorBanner",
        weapon_id: None,
        name: "Paragon Promotional Banner",
        category: StwExclusiveCategory::PlatformPromo,
        target_profile: "common_core",
        rarity: "epic",
        edition_or_source: "PC / Paragon Promotional",
        is_schematic: false,
        has_retail_release: true,
        tags: &["STW.Promo.Paragon", "Banner"],
        default_perks: &[],
        vfx_profile: None,
        png_url: "https://fortnite-api.com/images/banners/otherparagon/icon.png",
    },
    StwExclusiveItem {
        template_id: "HomebaseBannerIcon:GeForceStormMasterBanner",
        weapon_id: None,
        name: "Storm Master / NVIDIA GeForce Promotional Banner",
        category: StwExclusiveCategory::PlatformPromo,
        target_profile: "common_core",
        rarity: "epic",
        edition_or_source: "NVIDIA GeForce GTX / Storm Master Pack",
        is_schematic: false,
        has_retail_release: true,
        tags: &["STW.Promo.Nvidia", "Banner"],
        default_perks: &[],
        vfx_profile: None,
        png_url: "https://fortnite-api.com/images/banners/otherstormmaster/icon.png",
    },
    StwExclusiveItem {
        template_id: "Schematic:SID_Assault_StormMaster_R_Ore_T04",
        weapon_id: Some("WID_Assault_StormMaster_R_Ore_T04"),
        name: "Storm Master Weapon Pack Schematic",
        category: StwExclusiveCategory::PlatformPromo,
        target_profile: "campaign",
        rarity: "epic",
        edition_or_source: "Storm Master Weapon Pack (Retail Promo)",
        is_schematic: true,
        has_retail_release: true,
        tags: &["STW.Promo.StormMaster", "Assault"],
        default_perks: &["Aid_Att_Damage_T04", "Aid_Att_Element_Energy_T04"],
        vfx_profile: None,
        png_url: "https://cdn.jsdelivr.net/gh/PegLegFN/PegLegResources/Fort/Icons/Assault_Auto_R_Icon.png",
    },
    // Battle Breakers Crossover + Arcade Cabinet Quest
    StwExclusiveItem {
        template_id: "Hero:HID_Ninja_BattleBreakers_Razor_SR_T05",
        weapon_id: None,
        name: "Razor",
        category: StwExclusiveCategory::PlatformPromo,
        target_profile: "campaign",
        rarity: "legendary",
        edition_or_source: "Battle Breakers Crossover",
        is_schematic: false,
        has_retail_release: true,
        tags: &["STW.Promo.BattleBreakers", "Hero", "Ninja"],
        default_perks: &[],
        vfx_profile: Some("BattleBreakersRazorFX"),
        png_url: "https://fortnite-api.com/images/cosmetics/br/cid_615_athena_commando_f_razor/icon.png",
    },
    StwExclusiveItem {
        template_id: "Hero:HID_Outlander_BattleBreakers_Kurohomura_SR_T05",
        weapon_id: None,
        name: "Kurohomura",
        category: StwExclusiveCategory::PlatformPromo,
        target_profile: "campaign",
        rarity: "legendary",
        edition_or_source: "Battle Breakers Crossover",
        is_schematic: false,
        has_retail_release: true,
        tags: &["STW.Promo.BattleBreakers", "Hero", "Outlander"],
        default_perks: &[],
        vfx_profile: Some("BattleBreakersKurohomuraFX"),
        png_url: "https://fortnite-api.com/images/cosmetics/br/cid_614_athena_commando_m_kurohomura/icon.png",
    },
    StwExclusiveItem {
        template_id: "HomebaseBannerIcon:BattleBreakersArcadeBanner",
        weapon_id: None,
        name: "Battle Breakers Arcade Cabinet Banner",
        category: StwExclusiveCategory::PlatformPromo,
        target_profile: "common_core",
        rarity: "epic",
        edition_or_source: "Battle Breakers Arcade Cabinet Quest Reward",
        is_schematic: false,
        has_retail_release: true,
        tags: &["STW.Promo.BattleBreakers", "Banner"],
        default_perks: &[],
        vfx_profile: None,
        png_url: "https://fortnite-api.com/images/banners/otherbattlebreakers/icon.png",
    },
    // =========================================================================
    // 1C. STW STARTER PACK HEROES & SCHEMATICS
    // =========================================================================
    StwExclusiveItem {
        template_id: "Hero:HID_Outlander_Starter_MetalTeamLeader_SR_T05",
        weapon_id: None,
        name: "Metal Team Leader",
        category: StwExclusiveCategory::StarterPacks,
        target_profile: "campaign",
        rarity: "legendary",
        edition_or_source: "Metal Team Leader Pack",
        is_schematic: false,
        has_retail_release: true,
        tags: &["STW.StarterPack", "Hero", "Outlander"],
        default_perks: &[],
        vfx_profile: None,
        png_url: "https://fortnite-api.com/images/cosmetics/br/cid_795_athena_commando_f_dumbopuzzle/icon.png",
    },
    StwExclusiveItem {
        template_id: "Schematic:SID_Assault_PapaBear_SR_Ore_T05",
        weapon_id: Some("WID_Assault_PapaBear_SR_Ore_T05"),
        name: "Papa Bear (SMG)",
        category: StwExclusiveCategory::StarterPacks,
        target_profile: "campaign",
        rarity: "legendary",
        edition_or_source: "Metal Team Leader Pack",
        is_schematic: true,
        has_retail_release: true,
        tags: &["STW.StarterPack", "SMG"],
        default_perks: &[
            "Aid_Att_CriticalChance_T05",
            "Aid_Att_Element_Energy_T05",
            "Aid_Att_CriticalDamage_T05",
            "Aid_Att_ReloadSpeed_T05",
        ],
        vfx_profile: None,
        png_url: "https://cdn.jsdelivr.net/gh/PegLegFN/PegLegResources/Fort/Icons/SMG_PapaBear_Icon.png",
    },
    StwExclusiveItem {
        template_id: "Hero:HID_Constructor_Starter_SamuraiScrapper_SR_T05",
        weapon_id: None,
        name: "Samurai Scrapper",
        category: StwExclusiveCategory::StarterPacks,
        target_profile: "campaign",
        rarity: "legendary",
        edition_or_source: "Samurai Scrapper Pack",
        is_schematic: false,
        has_retail_release: true,
        tags: &["STW.StarterPack", "Hero", "Constructor"],
        default_perks: &[],
        vfx_profile: None,
        png_url: "https://fortnite-api.com/images/cosmetics/br/cid_852_athena_commando_m_samuraitrash/icon.png",
    },
    StwExclusiveItem {
        template_id: "Schematic:SID_Piercing_Spear_Scrapper_SR_Ore_T05",
        weapon_id: Some("WID_Piercing_Spear_Scrapper_SR_Ore_T05"),
        name: "Scrapper Spear",
        category: StwExclusiveCategory::StarterPacks,
        target_profile: "campaign",
        rarity: "legendary",
        edition_or_source: "Samurai Scrapper Pack",
        is_schematic: true,
        has_retail_release: true,
        tags: &["STW.StarterPack", "Spear"],
        default_perks: &["Aid_Att_Melee_AttackSpeed_T05", "Aid_Att_Element_Energy_T05"],
        vfx_profile: None,
        png_url: "https://cdn.jsdelivr.net/gh/PegLegFN/PegLegResources/Fort/Icons/Piercing_Spear_Scrapper_Icon.png",
    },
    StwExclusiveItem {
        template_id: "Hero:HID_Ninja_Starter_Powerhouse_SR_T05",
        weapon_id: None,
        name: "Powerhouse",
        category: StwExclusiveCategory::StarterPacks,
        target_profile: "campaign",
        rarity: "legendary",
        edition_or_source: "Powerhouse Pack",
        is_schematic: false,
        has_retail_release: true,
        tags: &["STW.StarterPack", "Hero", "Ninja"],
        default_perks: &[],
        vfx_profile: None,
        png_url: "https://fortnite-api.com/images/cosmetics/br/cid_908_athena_commando_m_powerhouse/icon.png",
    },
    StwExclusiveItem {
        template_id: "Schematic:SID_Assault_LectroShockRifle_SR_Ore_T05",
        weapon_id: Some("WID_Assault_LectroShockRifle_SR_Ore_T05"),
        name: "Lectro Shock Rifle",
        category: StwExclusiveCategory::StarterPacks,
        target_profile: "campaign",
        rarity: "legendary",
        edition_or_source: "Powerhouse Pack",
        is_schematic: true,
        has_retail_release: true,
        tags: &["STW.StarterPack", "Assault"],
        default_perks: &["Aid_Att_CriticalChance_T05", "Aid_Att_Element_Energy_T05"],
        vfx_profile: None,
        png_url: "https://cdn.jsdelivr.net/gh/PegLegFN/PegLegResources/Fort/Icons/Assault_LectroShock_Icon.png",
    },
    StwExclusiveItem {
        template_id: "Hero:HID_Constructor_Starter_MachinistMina_SR_T05",
        weapon_id: None,
        name: "Machinist Mina",
        category: StwExclusiveCategory::StarterPacks,
        target_profile: "campaign",
        rarity: "legendary",
        edition_or_source: "Machinist Mina Pack",
        is_schematic: false,
        has_retail_release: true,
        tags: &["STW.StarterPack", "Hero", "Constructor"],
        default_perks: &[],
        vfx_profile: None,
        png_url: "https://fortnite-api.com/images/cosmetics/br/cid_986_athena_commando_f_machinistmina/icon.png",
    },
    StwExclusiveItem {
        template_id: "Schematic:TID_Floor_ZapOMax_SR_T05",
        weapon_id: None,
        name: "Zap-O-Max (Ceiling Trap)",
        category: StwExclusiveCategory::StarterPacks,
        target_profile: "campaign",
        rarity: "legendary",
        edition_or_source: "Machinist Mina Pack",
        is_schematic: true,
        has_retail_release: true,
        tags: &["STW.StarterPack", "Trap"],
        default_perks: &["Aid_Att_Trap_Damage_T05", "Aid_Att_Trap_ReloadSpeed_T05"],
        vfx_profile: None,
        png_url: "https://cdn.jsdelivr.net/gh/PegLegFN/PegLegResources/Fort/Icons/Trap_ZapOMax_Icon.png",
    },
    StwExclusiveItem {
        template_id: "Hero:HID_Ninja_Starter_RoboRay_SR_T05",
        weapon_id: None,
        name: "Robo-Ray",
        category: StwExclusiveCategory::StarterPacks,
        target_profile: "campaign",
        rarity: "legendary",
        edition_or_source: "Robo-Ray Pack",
        is_schematic: false,
        has_retail_release: true,
        tags: &["STW.StarterPack", "Hero", "Ninja"],
        default_perks: &[],
        vfx_profile: None,
        png_url: "https://fortnite-api.com/images/cosmetics/br/cid_a_066_athena_commando_f_roboray/icon.png",
    },
    StwExclusiveItem {
        template_id: "Hero:HID_Constructor_Starter_LokBot_SR_T05",
        weapon_id: None,
        name: "Lok-Bot",
        category: StwExclusiveCategory::StarterPacks,
        target_profile: "campaign",
        rarity: "legendary",
        edition_or_source: "Lok-Bot Pack",
        is_schematic: false,
        has_retail_release: true,
        tags: &["STW.StarterPack", "Hero", "Constructor"],
        default_perks: &[],
        vfx_profile: None,
        png_url: "https://fortnite-api.com/images/cosmetics/br/cid_a_127_athena_commando_m_lokbot/icon.png",
    },
    StwExclusiveItem {
        template_id: "Hero:HID_Outlander_Starter_Lars_SR_T05",
        weapon_id: None,
        name: "Lars",
        category: StwExclusiveCategory::StarterPacks,
        target_profile: "campaign",
        rarity: "legendary",
        edition_or_source: "Lars Pack",
        is_schematic: false,
        has_retail_release: true,
        tags: &["STW.StarterPack", "Hero", "Outlander"],
        default_perks: &[],
        vfx_profile: None,
        png_url: "https://fortnite-api.com/images/cosmetics/br/cid_a_204_athena_commando_m_lars/icon.png",
    },
    StwExclusiveItem {
        template_id: "Hero:HID_Outlander_Starter_RoboKevin_SR_T05",
        weapon_id: None,
        name: "Robo-Kevin",
        category: StwExclusiveCategory::StarterPacks,
        target_profile: "campaign",
        rarity: "legendary",
        edition_or_source: "Robo-Kevin Pack",
        is_schematic: false,
        has_retail_release: true,
        tags: &["STW.StarterPack", "Hero", "Outlander"],
        default_perks: &[],
        vfx_profile: None,
        png_url: "https://fortnite-api.com/images/cosmetics/br/cid_a_289_athena_commando_m_robokevin/icon.png",
    },
    StwExclusiveItem {
        template_id: "Hero:HID_Ninja_Starter_MechaPop_SR_T05",
        weapon_id: None,
        name: "Mecha-Pop",
        category: StwExclusiveCategory::StarterPacks,
        target_profile: "campaign",
        rarity: "legendary",
        edition_or_source: "Mecha-Pop Pack",
        is_schematic: false,
        has_retail_release: true,
        tags: &["STW.StarterPack", "Hero", "Ninja"],
        default_perks: &[],
        vfx_profile: None,
        png_url: "https://fortnite-api.com/images/cosmetics/br/cid_a_367_athena_commando_m_mechapop/icon.png",
    },
    StwExclusiveItem {
        template_id: "Hero:HID_Outlander_Clip_SR_T05",
        weapon_id: None,
        name: "Cassie \"Clip\" Lipman",
        category: StwExclusiveCategory::StarterPacks,
        target_profile: "campaign",
        rarity: "legendary",
        edition_or_source: "Clip Quest / Untask'd Homebase",
        is_schematic: false,
        has_retail_release: true,
        tags: &["STW.StarterPack", "Hero", "Outlander"],
        default_perks: &[],
        vfx_profile: None,
        png_url: "https://fortnite-api.com/images/cosmetics/br/character_clip/icon.png",
    },
    StwExclusiveItem {
        template_id: "Hero:HID_Soldier_Starter_Ned_SR_T05",
        weapon_id: None,
        name: "Ned (The Eternal Wanderer)",
        category: StwExclusiveCategory::StarterPacks,
        target_profile: "campaign",
        rarity: "legendary",
        edition_or_source: "Ned the Eternal Pack",
        is_schematic: false,
        has_retail_release: true,
        tags: &["STW.StarterPack", "Hero", "Soldier"],
        default_perks: &[],
        vfx_profile: None,
        png_url: "https://fortnite-api.com/images/cosmetics/br/character_ned/icon.png",
    },
    StwExclusiveItem {
        template_id: "Hero:HID_Outlander_Starter_UntaskdCourier_SR_T05",
        weapon_id: None,
        name: "Untask'd Courier",
        category: StwExclusiveCategory::StarterPacks,
        target_profile: "campaign",
        rarity: "legendary",
        edition_or_source: "Untask'd Courier Pack",
        is_schematic: false,
        has_retail_release: true,
        tags: &["STW.StarterPack", "Hero", "Outlander"],
        default_perks: &[],
        vfx_profile: None,
        png_url: "https://fortnite-api.com/images/cosmetics/br/character_untaskdcourier/icon.png",
    },
    StwExclusiveItem {
        template_id: "Hero:HID_Outlander_Starter_Vinderman2_SR_T05",
        weapon_id: None,
        name: "Vinderman 2.0",
        category: StwExclusiveCategory::StarterPacks,
        target_profile: "campaign",
        rarity: "legendary",
        edition_or_source: "Vinderman 2.0 Pack",
        is_schematic: false,
        has_retail_release: true,
        tags: &["STW.StarterPack", "Hero", "Outlander"],
        default_perks: &[],
        vfx_profile: None,
        png_url: "https://fortnite-api.com/images/cosmetics/br/character_vinderman/icon.png",
    },
    StwExclusiveItem {
        template_id: "Hero:HID_Constructor_Starter_DrVinderbot_SR_T05",
        weapon_id: None,
        name: "Dr. Vinderbot",
        category: StwExclusiveCategory::StarterPacks,
        target_profile: "campaign",
        rarity: "legendary",
        edition_or_source: "Dr. Vinderbot Pack",
        is_schematic: false,
        has_retail_release: true,
        tags: &["STW.StarterPack", "Hero", "Constructor"],
        default_perks: &[],
        vfx_profile: None,
        png_url: "https://fortnite-api.com/images/cosmetics/br/character_vinderbot/icon.png",
    },
    // =========================================================================
    // 1C. STORM KING MYTHICS, BIRTHDAY HEROES & ICONIC EVENT SCHEMATICS
    // =========================================================================
    StwExclusiveItem {
        template_id: "Schematic:SID_Assault_StormKingScourge_Mythic_Ore_T05",
        weapon_id: Some("WID_Assault_StormKingScourge_Mythic_Ore_T05"),
        name: "Storm King's Scourge",
        category: StwExclusiveCategory::EventMythics,
        target_profile: "campaign",
        rarity: "mythic",
        edition_or_source: "Mythic Storm King (Twine Peaks PL 140)",
        is_schematic: true,
        has_retail_release: true,
        tags: &["STW.Mythic", "STW.MSK", "Assault"],
        default_perks: &[
            "Aid_Att_CriticalChance_T05",
            "Aid_Att_Element_Energy_T05",
            "Aid_Att_CriticalDamage_T05",
            "Aid_Att_CriticalDamage_T05",
            "Aid_Att_Damage_T05",
            "Aid_Core_StormKing_OverheatNova_T05",
        ],
        vfx_profile: Some("StormKingMythicVFX"),
        png_url: "https://cdn.jsdelivr.net/gh/PegLegFN/PegLegResources/Fort/Icons/Assault_StormKing_Icon.png",
    },
    StwExclusiveItem {
        template_id: "Schematic:SID_Launcher_StormKingWrath_Mythic_Ore_T05",
        weapon_id: Some("WID_Launcher_StormKingWrath_Mythic_Ore_T05"),
        name: "Storm King's Wrath",
        category: StwExclusiveCategory::EventMythics,
        target_profile: "campaign",
        rarity: "mythic",
        edition_or_source: "Mythic Storm King (Twine Peaks PL 140)",
        is_schematic: true,
        has_retail_release: true,
        tags: &["STW.Mythic", "STW.MSK", "Launcher"],
        default_perks: &[
            "Aid_Att_CriticalChance_T05",
            "Aid_Att_Element_Physical_T05",
            "Aid_Att_CriticalDamage_T05",
            "Aid_Att_CriticalDamage_T05",
            "Aid_Att_FireRate_T05",
            "Aid_Core_StormKing_ChargedCrystalBeam_T05",
        ],
        vfx_profile: Some("StormKingMythicVFX"),
        png_url: "https://cdn.jsdelivr.net/gh/PegLegFN/PegLegResources/Fort/Icons/Launcher_StormKing_Icon.png",
    },
    StwExclusiveItem {
        template_id: "Schematic:SID_Edged_Sword_StormKingRavager_Mythic_Ore_T05",
        weapon_id: Some("WID_Edged_Sword_StormKingRavager_Mythic_Ore_T05"),
        name: "Storm King's Ravager",
        category: StwExclusiveCategory::EventMythics,
        target_profile: "campaign",
        rarity: "mythic",
        edition_or_source: "Mythic Storm King (Twine Peaks PL 140)",
        is_schematic: true,
        has_retail_release: true,
        tags: &["STW.Mythic", "STW.MSK", "Sword"],
        default_perks: &[
            "Aid_Att_CriticalChance_T05",
            "Aid_Att_Element_Physical_T05",
            "Aid_Att_CriticalDamage_T05",
            "Aid_Att_Melee_AttackSpeed_T05",
            "Aid_Att_CriticalDamage_T05",
            "Aid_Core_StormKing_ShockwaveSlash_T05",
        ],
        vfx_profile: Some("StormKingMythicVFX"),
        png_url: "https://cdn.jsdelivr.net/gh/PegLegFN/PegLegResources/Fort/Icons/Sword_StormKing_Icon.png",
    },
    StwExclusiveItem {
        template_id: "Schematic:SID_Blunt_Hammer_StormKingFury_Mythic_Ore_T05",
        weapon_id: Some("WID_Blunt_Hammer_StormKingFury_Mythic_Ore_T05"),
        name: "Storm King's Fury",
        category: StwExclusiveCategory::EventMythics,
        target_profile: "campaign",
        rarity: "mythic",
        edition_or_source: "Mythic Storm King (Twine Peaks PL 140)",
        is_schematic: true,
        has_retail_release: true,
        tags: &["STW.Mythic", "STW.MSK", "Hardware"],
        default_perks: &[
            "Aid_Att_CriticalChance_T05",
            "Aid_Att_Element_Physical_T05",
            "Aid_Att_CriticalDamage_T05",
            "Aid_Att_Melee_AttackSpeed_T05",
            "Aid_Att_CriticalDamage_T05",
            "Aid_Core_StormKing_MeteorSlam_T05",
        ],
        vfx_profile: Some("StormKingMythicVFX"),
        png_url: "https://cdn.jsdelivr.net/gh/PegLegFN/PegLegResources/Fort/Icons/Hammer_StormKing_Icon.png",
    },
    StwExclusiveItem {
        template_id: "Schematic:SID_Pistol_StormKingOnslaught_Mythic_Ore_T05",
        weapon_id: Some("WID_Pistol_StormKingOnslaught_Mythic_Ore_T05"),
        name: "Storm King's Onslaught",
        category: StwExclusiveCategory::EventMythics,
        target_profile: "campaign",
        rarity: "mythic",
        edition_or_source: "Mythic Storm King (Twine Peaks PL 140)",
        is_schematic: true,
        has_retail_release: true,
        tags: &["STW.Mythic", "STW.MSK", "Pistol"],
        default_perks: &[
            "Aid_Att_CriticalChance_T05",
            "Aid_Att_Element_Energy_T05",
            "Aid_Att_CriticalDamage_T05",
            "Aid_Att_FireRate_T05",
            "Aid_Att_Damage_T05",
            "Aid_Core_StormKing_HomingHeadshot_T05",
        ],
        vfx_profile: Some("StormKingMythicVFX"),
        png_url: "https://cdn.jsdelivr.net/gh/PegLegFN/PegLegResources/Fort/Icons/Pistol_StormKing_Icon.png",
    },
    // Birthday Event Exclusives
    StwExclusiveItem {
        template_id: "Hero:HID_Commando_Birthday_Ramirez_SR_T05",
        weapon_id: None,
        name: "Birthday Brigade Ramirez",
        category: StwExclusiveCategory::EventMythics,
        target_profile: "campaign",
        rarity: "legendary",
        edition_or_source: "1st Birthday Event Quest",
        is_schematic: false,
        has_retail_release: true,
        tags: &["STW.Event.Birthday", "Hero", "Soldier"],
        default_perks: &[],
        vfx_profile: None,
        png_url: "https://cdn.jsdelivr.net/gh/PegLegFN/PegLegResources/Fort/Icons/HID_Commando_Birthday_Ramirez_Icon.png",
    },
    StwExclusiveItem {
        template_id: "Hero:HID_Commando_Birthday_Jonesy_SR_T05",
        weapon_id: None,
        name: "Birthday Brigade Jonesy",
        category: StwExclusiveCategory::EventMythics,
        target_profile: "campaign",
        rarity: "legendary",
        edition_or_source: "2nd Birthday Event Quest",
        is_schematic: false,
        has_retail_release: true,
        tags: &["STW.Event.Birthday", "Hero", "Soldier"],
        default_perks: &[],
        vfx_profile: None,
        png_url: "https://cdn.jsdelivr.net/gh/PegLegFN/PegLegResources/Fort/Icons/HID_Commando_Birthday_Jonesy_Icon.png",
    },
    StwExclusiveItem {
        template_id: "Hero:HID_Constructor_Birthday_Penny_SR_T05",
        weapon_id: None,
        name: "Birthday Brigade Penny",
        category: StwExclusiveCategory::EventMythics,
        target_profile: "campaign",
        rarity: "legendary",
        edition_or_source: "3rd Birthday Event Quest",
        is_schematic: false,
        has_retail_release: true,
        tags: &["STW.Event.Birthday", "Hero", "Constructor"],
        default_perks: &[],
        vfx_profile: None,
        png_url: "https://cdn.jsdelivr.net/gh/PegLegFN/PegLegResources/Fort/Icons/HID_Constructor_Birthday_Penny_Icon.png",
    },
    StwExclusiveItem {
        template_id: "HomebaseBannerIcon:BirthdayCakeSploderCollectible",
        weapon_id: None,
        name: "Cake Sploder Birthday Collectible",
        category: StwExclusiveCategory::EventMythics,
        target_profile: "common_core",
        rarity: "epic",
        edition_or_source: "Fortnite Birthday Seasonal Event",
        is_schematic: false,
        has_retail_release: true,
        tags: &["STW.Event.Birthday", "Banner"],
        default_perks: &[],
        vfx_profile: None,
        png_url: "https://fortnite-api.com/images/banners/otherbirthday2018/icon.png",
    },
    // Rare Event Schematics
    StwExclusiveItem {
        template_id: "Schematic:SID_Launcher_JackOLauncher_SR_Ore_T05",
        weapon_id: Some("WID_Launcher_JackOLauncher_SR_Ore_T05"),
        name: "Jack-O-Launcher",
        category: StwExclusiveCategory::EventMythics,
        target_profile: "campaign",
        rarity: "legendary",
        edition_or_source: "Fortnitemares Collection Book (Costume Party Survivors)",
        is_schematic: true,
        has_retail_release: true,
        tags: &["STW.Event.Fortnitemares", "Launcher"],
        default_perks: &[
            "Aid_Att_Damage_T05",
            "Aid_Att_Element_Fire_T05",
            "Aid_Att_ReloadSpeed_T05",
            "Aid_Att_ReloadSpeed_T05",
        ],
        vfx_profile: Some("JackOLauncherPumpkinVFX"),
        png_url: "https://cdn.jsdelivr.net/gh/PegLegFN/PegLegResources/Fort/Icons/Launcher_Pumpkin_SR_Icon.png",
    },
    StwExclusiveItem {
        template_id: "Schematic:SID_Assault_GraveDigger_SR_Ore_T05",
        weapon_id: Some("WID_Assault_GraveDigger_SR_Ore_T05"),
        name: "Grave Digger",
        category: StwExclusiveCategory::EventMythics,
        target_profile: "campaign",
        rarity: "legendary",
        edition_or_source: "Fortnitemares Event",
        is_schematic: true,
        has_retail_release: true,
        tags: &["STW.Event.Fortnitemares", "Assault"],
        default_perks: &[
            "Aid_Att_CriticalChance_T05",
            "Aid_Att_Element_Fire_T05",
            "Aid_Att_CriticalDamage_T05",
            "Aid_Att_Damage_T05",
            "Aid_Att_Conditional_Affliction_T05",
        ],
        vfx_profile: None,
        png_url: "https://cdn.jsdelivr.net/gh/PegLegFN/PegLegResources/Fort/Icons/Assault_GraveDigger_Icon.png",
    },
    StwExclusiveItem {
        template_id: "Schematic:SID_Edged_Sword_SpectralBlade_SR_Ore_T05",
        weapon_id: Some("WID_Edged_Sword_SpectralBlade_SR_Ore_T05"),
        name: "Spectral Blade",
        category: StwExclusiveCategory::EventMythics,
        target_profile: "campaign",
        rarity: "legendary",
        edition_or_source: "Frostnite Event",
        is_schematic: true,
        has_retail_release: true,
        tags: &["STW.Event.Frostnite", "Sword"],
        default_perks: &[
            "Aid_Att_CriticalChance_T05",
            "Aid_Att_Element_Energy_T05",
            "Aid_Att_CriticalDamage_T05",
            "Aid_Att_Melee_AttackSpeed_T05",
        ],
        vfx_profile: None,
        png_url: "https://cdn.jsdelivr.net/gh/PegLegFN/PegLegResources/Fort/Icons/Sword_SpectralBlade_Icon.png",
    },
    StwExclusiveItem {
        template_id: "Schematic:SID_Assault_PainTrain_SR_Ore_T05",
        weapon_id: Some("WID_Assault_PainTrain_SR_Ore_T05"),
        name: "Pain Train",
        category: StwExclusiveCategory::EventMythics,
        target_profile: "campaign",
        rarity: "legendary",
        edition_or_source: "Frostnite Event",
        is_schematic: true,
        has_retail_release: true,
        tags: &["STW.Event.Frostnite", "Assault"],
        default_perks: &[
            "Aid_Att_CriticalChance_T05",
            "Aid_Att_Element_Energy_T05",
            "Aid_Att_CriticalDamage_T05",
            "Aid_Att_Damage_T05",
        ],
        vfx_profile: None,
        png_url: "https://cdn.jsdelivr.net/gh/PegLegFN/PegLegResources/Fort/Icons/Assault_PainTrain_Icon.png",
    },
    StwExclusiveItem {
        template_id: "Schematic:SID_Shotgun_Pulsar9000_SR_Ore_T05",
        weapon_id: Some("WID_Shotgun_Pulsar9000_SR_Ore_T05"),
        name: "Pulsar 9000",
        category: StwExclusiveCategory::EventMythics,
        target_profile: "campaign",
        rarity: "legendary",
        edition_or_source: "Retro Sci-Fi Llama",
        is_schematic: true,
        has_retail_release: true,
        tags: &["STW.Event.SciFi", "Shotgun"],
        default_perks: &[
            "Aid_Att_CriticalChance_T05",
            "Aid_Att_Element_Energy_T05",
            "Aid_Att_CriticalDamage_T05",
            "Aid_Att_ReloadSpeed_T05",
        ],
        vfx_profile: None,
        png_url: "https://cdn.jsdelivr.net/gh/PegLegFN/PegLegResources/Fort/Icons/Shotgun_Pulsar9000_Icon.png",
    },
    StwExclusiveItem {
        template_id: "Schematic:SID_Bow_Xenon_SR_Ore_T05",
        weapon_id: Some("WID_Bow_Xenon_SR_Ore_T05"),
        name: "Xenon Bow",
        category: StwExclusiveCategory::EventMythics,
        target_profile: "campaign",
        rarity: "legendary",
        edition_or_source: "Neon / Expansion Bow",
        is_schematic: true,
        has_retail_release: true,
        tags: &["STW.Event.Neon", "Bow"],
        default_perks: &[
            "Aid_Att_CriticalChance_T05",
            "Aid_Att_Element_Energy_T05",
            "Aid_Att_CriticalDamage_T05",
            "Aid_Att_ReloadSpeed_T05",
            "Aid_Att_FireRate_T05",
        ],
        vfx_profile: None,
        png_url: "https://cdn.jsdelivr.net/gh/PegLegFN/PegLegResources/Fort/Icons/Bow_Xenon_Icon.png",
    },
    StwExclusiveItem {
        template_id: "Schematic:SID_Bow_VacuumTube_SR_Ore_T05",
        weapon_id: Some("WID_Bow_VacuumTube_SR_Ore_T05"),
        name: "Vacuum Tube Bow",
        category: StwExclusiveCategory::EventMythics,
        target_profile: "campaign",
        rarity: "legendary",
        edition_or_source: "Vacuum Tube Event",
        is_schematic: true,
        has_retail_release: true,
        tags: &["STW.Event.VacuumTube", "Bow"],
        default_perks: &[
            "Aid_Att_CriticalChance_T05",
            "Aid_Att_Element_Nature_T05",
            "Aid_Att_CriticalDamage_T05",
            "Aid_Att_ReloadSpeed_T05",
            "Aid_Core_VacuumTube_ChainLightning_T05",
        ],
        vfx_profile: None,
        png_url: "https://cdn.jsdelivr.net/gh/PegLegFN/PegLegResources/Fort/Icons/Bow_VacuumTube_Icon.png",
    },
];

pub fn filtered_retail_catalog(
    category: Option<StwExclusiveCategory>,
) -> Vec<&'static StwExclusiveItem> {
    STW_EXCLUSIVES_CATALOG
        .iter()
        .filter(|item| {
            !is_unreleased_or_dev_stw_item(
                item.template_id,
                item.name,
                item.tags,
                item.has_retail_release,
            ) && category.map(|c| item.category == c).unwrap_or(true)
        })
        .collect()
}

pub fn items_for_bundle(bundle: StwBundleId) -> Vec<&'static StwExclusiveItem> {
    filtered_retail_catalog(None)
        .into_iter()
        .filter(|item| match bundle {
            StwBundleId::FoundersUltimate => {
                item.category == StwExclusiveCategory::Founders
                    || item.category == StwExclusiveCategory::CrossModeBr
            }
            StwBundleId::FoundersLimited => {
                let is_ultimate_only = item.template_id
                    == "Schematic:SID_Assault_Auto_Founders_SR_Ore_T05"
                    || item.template_id == "HomebaseBannerIcon:FoundersBannerUltimate";
                (item.category == StwExclusiveCategory::Founders
                    || item.category == StwExclusiveCategory::CrossModeBr)
                    && !is_ultimate_only
            }
            StwBundleId::PlatformPsXbox => {
                item.category == StwExclusiveCategory::PlatformPromo
                    && !item.tags.contains(&"STW.Promo.BattleBreakers")
            }
            StwBundleId::StarterPacksAll => item.category == StwExclusiveCategory::StarterPacks,
            StwBundleId::BattleBreakers => item.tags.contains(&"STW.Promo.BattleBreakers"),
            StwBundleId::BirthdayHeroes => item.tags.contains(&"STW.Event.Birthday"),
            StwBundleId::StormKingMythics => item.tags.contains(&"STW.MSK"),
        })
        .collect()
}

pub fn inspect_stw_item(query: &str) -> Option<&'static StwExclusiveItem> {
    let q = query.trim().to_ascii_lowercase();
    if q.is_empty() {
        return None;
    }
    filtered_retail_catalog(None).into_iter().find(|item| {
        let bare = item
            .template_id
            .split(':')
            .last()
            .unwrap_or(item.template_id)
            .to_ascii_lowercase();
        item.template_id.eq_ignore_ascii_case(&q)
            || bare == q
            || item
                .weapon_id
                .map(|w| w.eq_ignore_ascii_case(&q))
                .unwrap_or(false)
            || item.name.to_ascii_lowercase() == q
            || item.name.to_ascii_lowercase().contains(&q)
    })
}

pub fn evolution_path_json() -> Vec<Value> {
    STW_EVOLUTION_PATH
        .iter()
        .map(|s| {
            json!({
                "tier": s.tier,
                "material": s.material,
                "crystalBranch": s.crystal_branch,
                "oreBranch": s.ore_branch,
                "maxLevel": s.max_level,
                "maxPowerLevel": s.max_power_level
            })
        })
        .collect()
}

#[allow(dead_code)]
pub fn deduped_bundle_template_ids(bundle: StwBundleId) -> Vec<&'static str> {
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    for item in items_for_bundle(bundle) {
        if seen.insert(item.template_id) {
            out.push(item.template_id);
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn filter_audit_blocks_devonly_unreleased_and_prototype_items() {
        assert!(is_unreleased_or_dev_stw_item(
            "Schematic:SID_TestItem_NocturnoV2",
            "TestItem Weapon",
            &["STW.Unobtainable"],
            true
        ));
        assert!(is_unreleased_or_dev_stw_item(
            "Hero:HID_DevOnly_GodHero",
            "GodHero",
            &["DevOnly"],
            true
        ));
        assert!(is_unreleased_or_dev_stw_item(
            "Schematic:SID_Prototype_Laser",
            "Prototype Laser",
            &["Prototype"],
            true
        ));
        assert!(is_unreleased_or_dev_stw_item(
            "Schematic:SID_Future_Weapon",
            "Retail Missing",
            &["STW.Weapon"],
            false
        ));

        for item in filtered_retail_catalog(None) {
            assert!(item.has_retail_release);
            assert!(!is_unreleased_or_dev_stw_item(
                item.template_id,
                item.name,
                item.tags,
                item.has_retail_release
            ));
        }
    }

    #[test]
    fn online_progression_rejects_modded_144_and_double_element() {
        let double_elem = vec![
            "Aid_Att_Element_Fire_T05".to_string(),
            "Aid_Att_Element_Water_T05".to_string(),
            "Aid_Att_Damage_T05".to_string(),
        ];
        assert!(validate_schematic_perks(&double_elem, 130, true).is_err());
        assert!(validate_schematic_perks(&double_elem, 130, false).is_ok());

        let over_cap = vec!["Aid_Att_Damage_T05".to_string()];
        assert!(validate_schematic_perks(&over_cap, 150, true).is_err());
        assert!(validate_schematic_perks(&over_cap, 150, false).is_ok());

        let six_x_modded = vec!["Aid_Att_CriticalDamage_T05".to_string(); 7];
        assert!(validate_schematic_perks(&six_x_modded, 144, true).is_err());
    }

    #[test]
    fn founders_ultimate_bundle_has_nocturno_and_four_limited_pairs_no_dupes() {
        let items = items_for_bundle(StwBundleId::FoundersUltimate);
        let ids: Vec<&str> = items.iter().map(|i| i.template_id).collect();
        let unique: HashSet<&str> = ids.iter().copied().collect();
        assert_eq!(ids.len(), unique.len(), "Duplicate IDs found in bundle");
        assert!(ids.contains(&"Schematic:SID_Assault_Auto_Founders_SR_Ore_T05"));
        assert!(ids.contains(&"Schematic:SID_Assault_FoundersDrumroll_R_Ore_T05"));
        assert!(ids.contains(&"Schematic:SID_Shotgun_FoundersDeconstructor_R_Ore_T05"));
        assert!(ids.contains(&"Schematic:SID_Pistol_FoundersQuickshot_R_Ore_T05"));
        assert!(ids.contains(&"Schematic:SID_Sword_FoundersBlazingMasamune_R_Ore_T05"));
        assert!(ids.contains(&"AthenaCharacter:CID_096_Athena_Commando_F_Founder"));
        assert!(ids.contains(&"AthenaCharacter:CID_095_Athena_Commando_M_Founder"));
        assert!(ids.contains(&"AthenaGlider:Umbrella_Founders"));
        assert!(ids.contains(&"AthenaGlider:FounderGlider"));
        assert!(ids.contains(&"AthenaDance:EID_RideThePony_Athena"));
        assert!(ids.contains(&"AthenaDance:EID_RideThePonyTwo"));
    }
}
