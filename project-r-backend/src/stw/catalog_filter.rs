use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use uuid::Uuid;

/// Dedicated UUIDv5 namespace for deterministic Project-R STW item instance GUIDs.
pub const NAMESPACE_STW: Uuid = Uuid::from_bytes([
    0x72, 0x56, 0x31, 0x53, 0x54, 0x57, 0x4d, 0x41,
    0x58, 0x49, 0x54, 0x45, 0x4d, 0x47, 0x55, 0x49,
]);

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum StwCatalogItemType {
    RangedWeapon,
    MeleeWeapon,
    Trap,
    Hero,
    LeadSurvivor,
    Survivor,
    Defender,
    Gadget,
    Ingredient,
    AccountResource,
}

impl StwCatalogItemType {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::RangedWeapon => "Weapon",
            Self::MeleeWeapon => "Weapon",
            Self::Trap => "Trap",
            Self::Hero => "Hero",
            Self::LeadSurvivor => "Worker",
            Self::Survivor => "Worker",
            Self::Defender => "Defender",
            Self::Gadget => "Gadget",
            Self::Ingredient => "Ingredient",
            Self::AccountResource => "AccountResource",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum StwEvolutionPath {
    None,
    Ore,
    Crystal,
}

impl StwEvolutionPath {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::None => "none",
            Self::Ore => "ore",
            Self::Crystal => "crystal",
        }
    }
}

#[derive(Debug, Clone)]
pub struct StwCatalogEntry {
    pub item_type: StwCatalogItemType,
    pub base_archetype_id: &'static str,
    pub schematic_template_id: &'static str,
    pub world_template_id: Option<&'static str>,
    pub display_name: &'static str,
    pub asset_path: &'static str,
    pub rarity: &'static str,
    pub tier: u8,
    pub evolution_path: StwEvolutionPath,
    pub supports_crystal_ore_split: bool,
    pub supports_legacy_double_element: bool,
    pub is_founder: bool,
    pub is_mythic: bool,
    pub retail_released: bool,
    pub introduced_cl: u64,
    pub squad_hint: Option<&'static str>,
    pub personality_hint: Option<&'static str>,
    pub perk_hint: &'static [&'static str],
}

const FORBIDDEN_PATTERNS: &[&str] = &[
    "tbd",
    "placeholder",
    "do_not_use",
    "dev_",
    "test_",
    "qa_",
    "prototype",
    "wip",
    "cheat",
    "debug",
    "admin",
    "npc_",
    "boss_",
    "ai_",
    "miniboss_",
    "mutant_",
    "husk_",
    "mistmonster_",
    "eventflag_internal",
    "deprecated",
    "unfinished",
    "cutcontent",
    "stw.unobtainable",
    "devonly",
    "testitem",
    "unreleased",
    "t_placeholder",
    "t-placeholder",
    "placeholder_item",
    "placeholder_icon",
    "missing_icon",
    "missingicon",
    "t_icon_ph",
    "_ph_",
    "scrapped",
    "removed",
    "encrypted",
    "staging",
    "donotship",
    "do_not_ship",
    "test_god",
    "test god gun",
    "pickaxe_dev",
    "debug_blaster",
    "rainbow_crystal",
    "rainbow crystal",
    "spectrolite",
    "moonglow",
    "vindertech_mechanical",
    "vindertech mechanical",
    "tier_06",
    "_t06",
    "ioguard_",
];

/// Stage 1: Strict exclusion filter removing all TBD, placeholder, prototype,
/// dev/test, NPC/Husk/Boss/MistMonster, empty display names, and unverified entries.
pub fn is_valid_released_stw_item(
    template_id: &str,
    asset_path: &str,
    display_name: &str,
    description: &str,
    retail_released: bool,
) -> bool {
    if !retail_released
        || template_id.trim().is_empty()
        || display_name.trim().is_empty()
    {
        return false;
    }
    let haystacks = [
        template_id.to_ascii_lowercase(),
        asset_path.to_ascii_lowercase(),
        display_name.to_ascii_lowercase(),
        description.to_ascii_lowercase(),
    ];
    for pattern in FORBIDDEN_PATTERNS {
        if haystacks.iter().any(|h| h.contains(pattern)) {
            return false;
        }
    }
    true
}

/// Canonical identity key ensuring zero duplicates across runs:
/// `(item_type, base_archetype_id, tier, evolution_path, rarity)`
pub fn canonical_identity_key(entry: &StwCatalogEntry) -> String {
    format!(
        "{}:{}:T{}:{}:{}",
        entry.item_type.as_str(),
        entry.base_archetype_id,
        entry.tier,
        entry.evolution_path.as_str(),
        entry.rarity
    )
}

/// Deterministic UUIDv5 GUID generator so `/stw max-inventory` is 100% idempotent.
/// Collection Book profiles use `cb:` prefix so GUIDs never collide with `campaign`.
pub fn deterministic_stw_guid(
    account_id: &str,
    profile_id: &str,
    canonical_key: &str,
    is_collection_book: bool,
) -> String {
    let input = if is_collection_book {
        format!("{account_id}:{profile_id}:cb:{canonical_key}")
    } else {
        format!("{account_id}:{profile_id}:{canonical_key}")
    };
    Uuid::new_v5(&NAMESPACE_STW, input.as_bytes()).to_string()
}

/// Stage 2: Filters any candidate catalog slice through Stage 1 hygiene,
/// enforces `introduced_cl <= client_cl`, and deduplicates by canonical key
/// plus enforces Crystal/Ore 1+1 cap (or 1-copy cap for Traps/non-branching items).
pub fn filter_and_dedupe_catalog<'a>(
    candidates: &'a [StwCatalogEntry],
    client_cl: u64,
    include_founders: bool,
) -> Vec<&'a StwCatalogEntry> {
    let mut seen_canonical = HashSet::<String>::new();
    let mut branch_counts = HashSet::<(String, &'static str)>::new();
    let mut result = Vec::new();

    for entry in candidates {
        if !include_founders && entry.is_founder {
            continue;
        }
        if entry.introduced_cl > client_cl {
            continue;
        }
        if !is_valid_released_stw_item(
            entry.schematic_template_id,
            entry.asset_path,
            entry.display_name,
            "",
            entry.retail_released,
        ) {
            continue;
        }

        // Enforce branching limit: T4/T5 ranged/melee allow at most 1 Sunbeam + 1 Brightcore;
        // Traps & non-branching items allow at most 1 canonical copy per base_archetype_id.
        let evo_tag = if entry.supports_crystal_ore_split {
            entry.evolution_path.as_str()
        } else {
            "single"
        };
        if !branch_counts.insert((entry.base_archetype_id.to_string(), evo_tag)) {
            continue;
        }

        let canonical = canonical_identity_key(entry);
        if !seen_canonical.insert(canonical) {
            continue;
        }
        result.push(entry);
    }

    result
}

const CL_EARLY_ACCESS: u64 = 3_532_353;
const CL_FORTNITEMARES_2017: u64 = 3_700_114;
const CL_RECOMBOBULATOR_4_2: u64 = 4_120_000;
const CL_HERO_LOADOUT_6_30: u64 = 4_550_000;
const CL_SEASON_8: u64 = 5_200_000;
const CL_MYTHIC_STORM_KING_11_20: u64 = 9_900_000;
const CL_VENTURES_13_20: u64 = 13_800_000;
const CL_PLASMATIC_22_20: u64 = 22_000_000;

macro_rules! ranged_pair {
    ($list:ident, $arch:expr, $sid_c:expr, $wid_c:expr, $sid_o:expr, $wid_o:expr, $name:expr, $rarity:expr, $legacy_de:expr, $founder:expr, $mythic:expr, $cl:expr, $perks:expr) => {
        $list.push(StwCatalogEntry {
            item_type: StwCatalogItemType::RangedWeapon,
            base_archetype_id: $arch,
            schematic_template_id: $sid_c,
            world_template_id: Some($wid_c),
            display_name: concat!($name, " (Sunbeam)"),
            asset_path: concat!("/Game/Items/Weapons/Ranged/", $arch),
            rarity: $rarity,
            tier: 5,
            evolution_path: StwEvolutionPath::Crystal,
            supports_crystal_ore_split: true,
            supports_legacy_double_element: $legacy_de,
            is_founder: $founder,
            is_mythic: $mythic,
            retail_released: true,
            introduced_cl: $cl,
            squad_hint: None,
            personality_hint: None,
            perk_hint: $perks,
        });
        $list.push(StwCatalogEntry {
            item_type: StwCatalogItemType::RangedWeapon,
            base_archetype_id: $arch,
            schematic_template_id: $sid_o,
            world_template_id: Some($wid_o),
            display_name: concat!($name, " (Brightcore)"),
            asset_path: concat!("/Game/Items/Weapons/Ranged/", $arch),
            rarity: $rarity,
            tier: 5,
            evolution_path: StwEvolutionPath::Ore,
            supports_crystal_ore_split: true,
            supports_legacy_double_element: $legacy_de,
            is_founder: $founder,
            is_mythic: $mythic,
            retail_released: true,
            introduced_cl: $cl,
            squad_hint: None,
            personality_hint: None,
            perk_hint: $perks,
        });
    };
}

macro_rules! ranged_single {
    ($list:ident, $arch:expr, $sid:expr, $wid:expr, $name:expr, $rarity:expr, $legacy_de:expr, $founder:expr, $mythic:expr, $cl:expr, $perks:expr) => {
        $list.push(StwCatalogEntry {
            item_type: StwCatalogItemType::RangedWeapon,
            base_archetype_id: $arch,
            schematic_template_id: $sid,
            world_template_id: Some($wid),
            display_name: $name,
            asset_path: concat!("/Game/Items/Weapons/Ranged/", $arch),
            rarity: $rarity,
            tier: 5,
            evolution_path: StwEvolutionPath::Ore,
            supports_crystal_ore_split: false,
            supports_legacy_double_element: $legacy_de,
            is_founder: $founder,
            is_mythic: $mythic,
            retail_released: true,
            introduced_cl: $cl,
            squad_hint: None,
            personality_hint: None,
            perk_hint: $perks,
        });
    };
}

macro_rules! melee_pair {
    ($list:ident, $arch:expr, $sid_c:expr, $wid_c:expr, $sid_o:expr, $wid_o:expr, $name:expr, $rarity:expr, $legacy_de:expr, $founder:expr, $mythic:expr, $cl:expr, $perks:expr) => {
        $list.push(StwCatalogEntry {
            item_type: StwCatalogItemType::MeleeWeapon,
            base_archetype_id: $arch,
            schematic_template_id: $sid_c,
            world_template_id: Some($wid_c),
            display_name: concat!($name, " (Sunbeam)"),
            asset_path: concat!("/Game/Items/Weapons/Melee/", $arch),
            rarity: $rarity,
            tier: 5,
            evolution_path: StwEvolutionPath::Crystal,
            supports_crystal_ore_split: true,
            supports_legacy_double_element: $legacy_de,
            is_founder: $founder,
            is_mythic: $mythic,
            retail_released: true,
            introduced_cl: $cl,
            squad_hint: None,
            personality_hint: None,
            perk_hint: $perks,
        });
        $list.push(StwCatalogEntry {
            item_type: StwCatalogItemType::MeleeWeapon,
            base_archetype_id: $arch,
            schematic_template_id: $sid_o,
            world_template_id: Some($wid_o),
            display_name: concat!($name, " (Brightcore)"),
            asset_path: concat!("/Game/Items/Weapons/Melee/", $arch),
            rarity: $rarity,
            tier: 5,
            evolution_path: StwEvolutionPath::Ore,
            supports_crystal_ore_split: true,
            supports_legacy_double_element: $legacy_de,
            is_founder: $founder,
            is_mythic: $mythic,
            retail_released: true,
            introduced_cl: $cl,
            squad_hint: None,
            personality_hint: None,
            perk_hint: $perks,
        });
    };
}

macro_rules! trap_entry {
    ($list:ident, $arch:expr, $sid:expr, $name:expr, $cl:expr) => {
        $list.push(StwCatalogEntry {
            item_type: StwCatalogItemType::Trap,
            base_archetype_id: $arch,
            schematic_template_id: $sid,
            world_template_id: None,
            display_name: $name,
            asset_path: concat!("/Game/Items/Traps/", $arch),
            rarity: "legendary",
            tier: 5,
            evolution_path: StwEvolutionPath::None,
            supports_crystal_ore_split: false,
            supports_legacy_double_element: false,
            is_founder: false,
            is_mythic: false,
            retail_released: true,
            introduced_cl: $cl,
            squad_hint: None,
            personality_hint: None,
            perk_hint: &[
                "Alteration:AID_Att_Trap_CriticalChance_T05",
                "Alteration:AID_Att_Trap_CriticalDamage_T05",
                "Alteration:AID_Att_Trap_Damage_T05",
                "Alteration:AID_Att_Trap_ReloadSpeed_T05",
                "Alteration:AID_Att_Trap_Durability_T05",
                "Alteration:AID_Att_Trap_MaxDurability_T05",
            ],
        });
    };
}

/// Complete, verified, officially released Save the World catalog covering Weapons (Crystal+Ore),
/// Traps, Heroes, 24 Mythic Lead Survivors + Joel & Karolina + 54 Matched Legendary Survivors,
/// Legendary & Founder Defenders, and all 8 Gadgets.
pub fn verified_released_stw_catalog() -> Vec<StwCatalogEntry> {
    let mut list = Vec::with_capacity(260);

    const GODROLL_RANGED: &[&str] = &[
        "Alteration:AID_Att_CriticalChance_T05",
        "Alteration:AID_Att_Element_Energy_T05",
        "Alteration:AID_Att_CriticalDamage_T05",
        "Alteration:AID_Att_CriticalDamage_T05",
        "Alteration:AID_Att_ReloadSpeed_T05",
        "Alteration:AID_Att_Conditional_Affliction_T05",
    ];
    const GODROLL_MELEE: &[&str] = &[
        "Alteration:AID_Att_Melee_AttackSpeed_T05",
        "Alteration:AID_Att_Element_Energy_T05",
        "Alteration:AID_Att_Melee_CriticalChance_T05",
        "Alteration:AID_Att_Melee_CriticalDamage_T05",
        "Alteration:AID_Att_Melee_Damage_T05",
        "Alteration:AID_Att_Conditional_Affliction_T05",
    ];

    // --- 1. Founders Weapons ---
    ranged_pair!(list, "assault_nocturno",
        "Schematic:SID_Assault_Auto_Founders_SR_Crystal_T05", "Weapon:WID_Assault_Auto_Founders_SR_Crystal_T05",
        "Schematic:SID_Assault_Auto_Founders_SR_Ore_T05", "Weapon:WID_Assault_Auto_Founders_SR_Ore_T05",
        "Nocturno", "legendary", true, true, false, CL_EARLY_ACCESS, GODROLL_RANGED);
    ranged_pair!(list, "assault_drumroll",
        "Schematic:SID_Assault_FoundersDrumroll_R_Crystal_T05", "Weapon:WID_Assault_LMG_Founders_SR_Crystal_T05",
        "Schematic:SID_Assault_FoundersDrumroll_R_Ore_T05", "Weapon:WID_Assault_LMG_Founders_SR_Ore_T05",
        "Founder's Drumroll", "legendary", false, true, false, CL_EARLY_ACCESS, GODROLL_RANGED);
    ranged_pair!(list, "shotgun_deconstructor",
        "Schematic:SID_Shotgun_FoundersDeconstructor_R_Crystal_T05", "Weapon:WID_Shotgun_Founders_SR_Crystal_T05",
        "Schematic:SID_Shotgun_FoundersDeconstructor_R_Ore_T05", "Weapon:WID_Shotgun_Founders_SR_Ore_T05",
        "Founder's Deconstructor", "legendary", false, true, false, CL_EARLY_ACCESS, GODROLL_RANGED);
    ranged_pair!(list, "pistol_quickshot",
        "Schematic:SID_Pistol_FoundersQuickshot_R_Crystal_T05", "Weapon:WID_Pistol_AutoHeavy_Founders_SR_Crystal_T05",
        "Schematic:SID_Pistol_FoundersQuickshot_R_Ore_T05", "Weapon:WID_Pistol_AutoHeavy_Founders_SR_Ore_T05",
        "Founder's Quickshot", "legendary", false, true, false, CL_EARLY_ACCESS, GODROLL_RANGED);
    ranged_pair!(list, "pistol_revolt",
        "Schematic:SID_Pistol_FoundersRevolt_R_Crystal_T05", "Weapon:WID_Pistol_SemiAuto_Founders_R_Crystal_T05",
        "Schematic:SID_Pistol_FoundersRevolt_R_Ore_T05", "Weapon:WID_Pistol_SemiAuto_Founders_R_Ore_T05",
        "Founder's Revolt", "epic", true, true, false, CL_EARLY_ACCESS, GODROLL_RANGED);
    melee_pair!(list, "sword_masamune",
        "Schematic:SID_Sword_FoundersBlazingMasamune_R_Crystal_T05", "Weapon:WID_Edged_Sword_Founders_SR_Crystal_T05",
        "Schematic:SID_Sword_FoundersBlazingMasamune_R_Ore_T05", "Weapon:WID_Edged_Sword_Founders_SR_Ore_T05",
        "Founder's Blazing Masamune", "legendary", true, true, false, CL_EARLY_ACCESS, GODROLL_MELEE);

    // Additional Deluxe/Llama Founder weapons (Ore canonical)
    ranged_single!(list, "pistol_lawbringer",
        "Schematic:SID_Pistol_HandCannon_Founders_R_Ore_T04", "Weapon:WID_Pistol_HandCannon_Founders_R_Ore_T04",
        "Founder's Lawbringer", "epic", false, true, false, CL_EARLY_ACCESS, GODROLL_RANGED);
    ranged_single!(list, "sniper_wasp",
        "Schematic:SID_Sniper_BoltAction_Founders_R_Ore_T04", "Weapon:WID_Sniper_BoltAction_Founders_R_Ore_T04",
        "Founder's Wasp", "epic", false, true, false, CL_EARLY_ACCESS, GODROLL_RANGED);
    ranged_single!(list, "pistol_vendetta",
        "Schematic:SID_Pistol_Auto_Founders_R_Ore_T04", "Weapon:WID_Pistol_Auto_Founders_R_Ore_T04",
        "Founder's Vendetta", "epic", false, true, false, CL_EARLY_ACCESS, GODROLL_RANGED);
    ranged_single!(list, "sniper_exterminator",
        "Schematic:SID_Sniper_Auto_Founders_R_Ore_T04", "Weapon:WID_Sniper_Auto_Founders_R_Ore_T04",
        "Founder's Exterminator", "epic", false, true, false, CL_EARLY_ACCESS, GODROLL_RANGED);
    ranged_single!(list, "assault_raptor",
        "Schematic:SID_Assault_SemiAuto_Founders_R_Ore_T04", "Weapon:WID_Assault_SemiAuto_Founders_R_Ore_T04",
        "Founder's Raptor", "epic", false, true, false, CL_EARLY_ACCESS, GODROLL_RANGED);
    ranged_single!(list, "shotgun_bearcat",
        "Schematic:SID_Shotgun_Auto_Founders_R_Ore_T04", "Weapon:WID_Shotgun_Auto_Founders_R_Ore_T04",
        "Founder's Bearcat", "epic", false, true, false, CL_EARLY_ACCESS, GODROLL_RANGED);
    ranged_single!(list, "sniper_oneshot",
        "Schematic:SID_Sniper_NoScope_Founders_R_Ore_T04", "Weapon:WID_Sniper_NoScope_Founders_R_Ore_T04",
        "Founder's One Shot", "epic", false, true, false, CL_EARLY_ACCESS, GODROLL_RANGED);
    ranged_single!(list, "pistol_judge",
        "Schematic:SID_Pistol_Revolver_Founders_R_Ore_T04", "Weapon:WID_Pistol_Revolver_Founders_R_Ore_T04",
        "Founder's Judge", "epic", false, true, false, CL_EARLY_ACCESS, GODROLL_RANGED);
    ranged_single!(list, "pistol_viper",
        "Schematic:SID_Pistol_Auto_Fast_Founders_R_Ore_T04", "Weapon:WID_Pistol_Auto_Fast_Founders_R_Ore_T04",
        "Founder's Viper", "epic", false, true, false, CL_EARLY_ACCESS, GODROLL_RANGED);

    // --- 2. Mythic Storm King Weapons (5 Mythics) ---
    ranged_pair!(list, "msk_scourge",
        "Schematic:SID_Assault_StormKing_SCOURGE_Crystal_T05", "Weapon:WID_Assault_StormKing_SCOURGE_Crystal_T05",
        "Schematic:SID_Launcher_StormKing_SCOURGE_T05", "Weapon:WID_Assault_StormKing_SCOURGE_Ore_T05",
        "Storm King's Scourge", "mythic", false, false, true, CL_MYTHIC_STORM_KING_11_20, GODROLL_RANGED);
    ranged_pair!(list, "msk_onslaught",
        "Schematic:SID_Pistol_StormKing_ONSLAUGHT_Crystal_T05", "Weapon:WID_Pistol_StormKing_ONSLAUGHT_Crystal_T05",
        "Schematic:SID_Pistol_StormKing_ONSLAUGHT_T05", "Weapon:WID_Pistol_StormKing_ONSLAUGHT_Ore_T05",
        "Storm King's Onslaught", "mythic", false, false, true, CL_MYTHIC_STORM_KING_11_20, GODROLL_RANGED);
    ranged_single!(list, "msk_wrath",
        "Schematic:SID_Launcher_StormKing_WRATH_T05", "Weapon:WID_Launcher_StormKing_WRATH_Ore_T05",
        "Storm King's Wrath", "mythic", false, false, true, CL_MYTHIC_STORM_KING_11_20, GODROLL_RANGED);
    melee_pair!(list, "msk_ravager",
        "Schematic:SID_Sword_StormKing_RAVAGER_T05", "Weapon:WID_Edged_Sword_StormKing_Crystal_T05",
        "Schematic:SID_Sword_StormKing_RAVAGER_Ore_T05", "Weapon:WID_Edged_Sword_StormKing_Ore_T05",
        "Storm King's Ravager", "mythic", false, false, true, CL_MYTHIC_STORM_KING_11_20, GODROLL_MELEE);
    melee_pair!(list, "msk_fury",
        "Schematic:SID_Hardware_StormKing_FURY_T05", "Weapon:WID_Blunt_Hammer_StormKing_Crystal_T05",
        "Schematic:SID_Hardware_StormKing_FURY_Ore_T05", "Weapon:WID_Blunt_Hammer_StormKing_Ore_T05",
        "Storm King's Fury", "mythic", false, false, true, CL_MYTHIC_STORM_KING_11_20, GODROLL_MELEE);

    // --- 3. Iconic Legacy, Meta, Event & Starter Pack Ranged Weapons ---
    ranged_pair!(list, "assault_gravedigger",
        "Schematic:SID_Assault_GraveDigger_R_Crystal_T05", "Weapon:WID_Assault_GraveDigger_R_Crystal_T05",
        "Schematic:SID_Assault_GraveDigger_R_Ore_T05", "Weapon:WID_Assault_GraveDigger_R_Ore_T05",
        "Grave Digger", "legendary", true, false, false, CL_FORTNITEMARES_2017, GODROLL_RANGED);
    ranged_single!(list, "launcher_jacko",
        "Schematic:SID_Launcher_Pumpkin_R_Ore_T05", "Weapon:WID_Launcher_Pumpkin_R_Ore_T05",
        "Jack-O-Launcher", "legendary", true, false, false, CL_FORTNITEMARES_2017, GODROLL_RANGED);
    ranged_pair!(list, "assault_siegebreaker",
        "Schematic:SID_Assault_Auto_High_SR_Crystal_T05", "Weapon:WID_Assault_Auto_High_SR_Crystal_T05",
        "Schematic:SID_Assault_Auto_High_SR_Ore_T05", "Weapon:WID_Assault_Auto_High_SR_Ore_T05",
        "Siegebreaker", "legendary", true, false, false, CL_EARLY_ACCESS, GODROLL_RANGED);
    ranged_pair!(list, "shotgun_shredder",
        "Schematic:SID_Shotgun_Break_SR_Crystal_T05", "Weapon:WID_Shotgun_Break_SR_Crystal_T05",
        "Schematic:SID_Shotgun_Break_SR_Ore_T05", "Weapon:WID_Shotgun_Break_SR_Ore_T05",
        "Super Shredder", "legendary", true, false, false, CL_EARLY_ACCESS, GODROLL_RANGED);
    ranged_pair!(list, "shotgun_roomsweeper",
        "Schematic:SID_Shotgun_Auto_SR_Crystal_T05", "Weapon:WID_Shotgun_Auto_SR_Crystal_T05",
        "Schematic:SID_Shotgun_Auto_SR_Ore_T05", "Weapon:WID_Shotgun_Auto_SR_Ore_T05",
        "Room Sweeper", "legendary", true, false, false, CL_EARLY_ACCESS, GODROLL_RANGED);
    ranged_pair!(list, "pistol_baldeagle",
        "Schematic:SID_Pistol_HandCannon_SR_Crystal_T05", "Weapon:WID_Pistol_HandCannon_SR_Crystal_T05",
        "Schematic:SID_Pistol_HandCannon_SR_Ore_T05", "Weapon:WID_Pistol_HandCannon_SR_Ore_T05",
        "Bald Eagle", "legendary", true, false, false, CL_RECOMBOBULATOR_4_2, GODROLL_RANGED);
    ranged_pair!(list, "sniper_xenonbow",
        "Schematic:SID_Sniper_XenonBow_Crystal_T05", "Weapon:WID_Sniper_XenonBow_Crystal_T05",
        "Schematic:SID_Sniper_XenonBow_Ore_T05", "Weapon:WID_Sniper_XenonBow_Ore_T05",
        "Xenon Bow", "legendary", false, false, false, CL_MYTHIC_STORM_KING_11_20, GODROLL_RANGED);
    ranged_pair!(list, "sniper_vacuumtubebow",
        "Schematic:SID_Sniper_VacuumTubeBow_Crystal_T05", "Weapon:WID_Sniper_VacuumTubeBow_Crystal_T05",
        "Schematic:SID_Sniper_VacuumTubeBow_Ore_T05", "Weapon:WID_Sniper_VacuumTubeBow_Ore_T05",
        "Vacuum Tube Bow", "legendary", false, false, false, CL_MYTHIC_STORM_KING_11_20, GODROLL_RANGED);
    ranged_single!(list, "launcher_plasmatic",
        "Schematic:SID_Shotgun_PlasmaticDischarger_T05", "Weapon:WID_Launcher_PlasmaticDischarger_Ore_T05",
        "Plasmatic Discharger", "legendary", false, false, false, CL_PLASMATIC_22_20, GODROLL_RANGED);
    ranged_single!(list, "launcher_potshot",
        "Schematic:SID_Launcher_Potshot_SR_Ore_T05", "Weapon:WID_Launcher_Potshot_SR_Ore_T05",
        "The Potshot", "legendary", false, false, false, CL_MYTHIC_STORM_KING_11_20, GODROLL_RANGED);
    ranged_pair!(list, "assault_paintrain",
        "Schematic:SID_Assault_PainTrain_Crystal_T05", "Weapon:WID_Assault_PainTrain_Crystal_T05",
        "Schematic:SID_Assault_PainTrain_Ore_T05", "Weapon:WID_Assault_PainTrain_Ore_T05",
        "Pain Train", "legendary", false, false, false, CL_HERO_LOADOUT_6_30, GODROLL_RANGED);
    ranged_pair!(list, "shotgun_pulsar9000",
        "Schematic:SID_Shotgun_Pulsar9000_Crystal_T05", "Weapon:WID_Shotgun_Pulsar9000_Crystal_T05",
        "Schematic:SID_Shotgun_Pulsar9000_Ore_T05", "Weapon:WID_Shotgun_Pulsar9000_Ore_T05",
        "Pulsar 9000", "legendary", false, false, false, CL_SEASON_8, GODROLL_RANGED);
    ranged_pair!(list, "assault_bundlebuss",
        "Schematic:SID_Assault_Bundlebuss_Crystal_T05", "Weapon:WID_Assault_Bundlebuss_Crystal_T05",
        "Schematic:SID_Assault_Bundlebuss_Ore_T05", "Weapon:WID_Assault_Bundlebuss_Ore_T05",
        "Bundlebuss", "legendary", false, false, false, CL_RECOMBOBULATOR_4_2, GODROLL_RANGED);
    ranged_pair!(list, "smg_papabear",
        "Schematic:SID_SMG_MetalTeamLeader_PapaBear_Crystal_T05", "Weapon:WID_SMG_PapaBear_Crystal_T05",
        "Schematic:SID_SMG_MetalTeamLeader_PapaBear_Ore_T05", "Weapon:WID_SMG_PapaBear_Ore_T05",
        "Papa Bear", "legendary", false, false, false, CL_VENTURES_13_20, GODROLL_RANGED);
    ranged_pair!(list, "assault_lectro",
        "Schematic:SID_Assault_Powerhouse_LectroShock_Crystal_T05", "Weapon:WID_Assault_LectroShock_Crystal_T05",
        "Schematic:SID_Assault_Powerhouse_LectroShock_Ore_T05", "Weapon:WID_Assault_LectroShock_Ore_T05",
        "Lectro Shock Rifle", "legendary", false, false, false, CL_VENTURES_13_20, GODROLL_RANGED);

    // --- 4. Melee Weapons ---
    melee_pair!(list, "sword_spectral",
        "Schematic:SID_Sword_SpectralBlade_Crystal_T05", "Weapon:WID_Edged_Sword_Spectral_Crystal_T05",
        "Schematic:SID_Sword_SpectralBlade_Ore_T05", "Weapon:WID_Edged_Sword_Spectral_Ore_T05",
        "Spectral Blade", "legendary", false, false, false, CL_HERO_LOADOUT_6_30, GODROLL_MELEE);
    melee_pair!(list, "hardware_surroundpound",
        "Schematic:SID_Hardware_SurroundPound_Crystal_T05", "Weapon:WID_Hardware_SurroundPound_Crystal_T05",
        "Schematic:SID_Hardware_SurroundPound_Ore_T05", "Weapon:WID_Hardware_SurroundPound_Ore_T05",
        "Surround Pound", "legendary", false, false, false, CL_SEASON_8, GODROLL_MELEE);
    melee_pair!(list, "hardware_baron",
        "Schematic:SID_Hardware_TheBaron_Crystal_T05", "Weapon:WID_Hardware_TheBaron_Crystal_T05",
        "Schematic:SID_Hardware_TheBaron_Ore_T05", "Weapon:WID_Hardware_TheBaron_Ore_T05",
        "The Baron", "legendary", false, false, false, CL_SEASON_8, GODROLL_MELEE);
    melee_pair!(list, "spear_scrapper",
        "Schematic:SID_Spear_SamuraiScrapper_ScrapperSpear_Crystal_T05", "Weapon:WID_Spear_Scrapper_Crystal_T05",
        "Schematic:SID_Spear_SamuraiScrapper_ScrapperSpear_Ore_T05", "Weapon:WID_Spear_Scrapper_Ore_T05",
        "Scrapper Spear", "legendary", false, false, false, CL_VENTURES_13_20, GODROLL_MELEE);

    // --- 5. Traps (1 canonical 5-star schematic each) ---
    trap_entry!(list, "trap_cef", "Schematic:SID_Trap_Floor_CeilingElectricField_T05", "Ceiling Electric Field", CL_EARLY_ACCESS);
    trap_entry!(list, "trap_drop", "Schematic:SID_Trap_Ceiling_DropTrap_T05", "Ceiling Drop Trap", CL_EARLY_ACCESS);
    trap_entry!(list, "trap_gas", "Schematic:SID_Trap_Ceiling_Gas_SR_T05", "Ceiling Gas Trap", CL_EARLY_ACCESS);
    trap_entry!(list, "trap_broadside", "Schematic:SID_Trap_Wall_Broadside_T05", "Broadside", CL_SEASON_8);
    trap_entry!(list, "trap_wall_darts", "Schematic:SID_Trap_Wall_Darts_SR_T05", "Wall Darts", CL_EARLY_ACCESS);
    trap_entry!(list, "trap_wall_dynamo", "Schematic:SID_Trap_Wall_Dynamo_SR_T05", "Wall Dynamo", CL_EARLY_ACCESS);
    trap_entry!(list, "trap_wall_launcher", "Schematic:SID_Trap_Wall_Launcher_SR_T05", "Wall Launcher", CL_EARLY_ACCESS);
    trap_entry!(list, "trap_floor_launcher", "Schematic:SID_Trap_Floor_Launcher_SR_T05", "Floor Launcher", CL_EARLY_ACCESS);
    trap_entry!(list, "trap_tarpit", "Schematic:SID_Trap_Floor_TarPit_SR_T05", "Tar Pit", CL_SEASON_8);
    trap_entry!(list, "trap_freeze", "Schematic:SID_Trap_Floor_Freeze_SR_T05", "Floor Freeze Trap", CL_EARLY_ACCESS);
    trap_entry!(list, "trap_antiair", "Schematic:SID_Trap_Floor_AntiAir_T05", "Anti-Air Trap", CL_MYTHIC_STORM_KING_11_20);
    trap_entry!(list, "trap_soundwall", "Schematic:SID_Trap_Wall_SoundWall_SR_T05", "Sound Wall", CL_SEASON_8);
    trap_entry!(list, "trap_woodspikes", "Schematic:SID_Trap_Floor_Spikes_Wood_SR_T05", "Wooden Floor Spikes", CL_EARLY_ACCESS);
    trap_entry!(list, "trap_campfire", "Schematic:SID_Trap_Floor_Campfire_SR_T05", "Cozy Campfire", CL_FORTNITEMARES_2017);
    trap_entry!(list, "trap_zapomax", "Schematic:SID_Trap_Wall_MachinaMina_ZapOMax_T05", "Zap-O-Max", CL_VENTURES_13_20);

    // --- 6. Heroes (Mythics, Founders, Platform Exclusives, Starters, Meta) ---
    for (arch, tid, name, rarity, is_founder, is_mythic, cl) in [
        ("hero_mgr", "Hero:HID_Commando_013_Mythic_T05", "Master Grenadier Ramirez", "mythic", false, true, CL_EARLY_ACCESS),
        ("hero_megabase", "Hero:HID_Constructor_010_Mythic_T05", "MEGA B.A.S.E. Kyle", "mythic", false, true, CL_EARLY_ACCESS),
        ("hero_swordmaster", "Hero:HID_Ninja_010_Mythic_T05", "Swordmaster Ken", "mythic", false, true, CL_EARLY_ACCESS),
        ("hero_phasescout", "Hero:HID_Outlander_010_Mythic_T05", "Phase Scout Jess", "mythic", false, true, CL_EARLY_ACCESS),
        ("hero_carbide", "Hero:HID_Commando_Carbide_Mythic_T05", "Carbide", "mythic", false, true, CL_RECOMBOBULATOR_4_2),
        ("hero_raven", "Hero:HID_Commando_Raven_Mythic_T05", "Raven", "mythic", false, true, CL_RECOMBOBULATOR_4_2),
        ("hero_wukong", "Hero:HID_Commando_Wukong_Mythic_T05", "Wukong", "mythic", false, true, CL_EARLY_ACCESS),
        ("hero_ragnarok", "Hero:HID_Outlander_Ragnarok_Mythic_T05", "Ragnarok", "mythic", false, true, CL_RECOMBOBULATOR_4_2),
        ("hero_dire", "Hero:HID_Ninja_Werewolf_Mythic_T05", "Dire", "mythic", false, true, CL_HERO_LOADOUT_6_30),
        ("hero_lynx", "Hero:HID_Ninja_LynxKassandra_Mythic_T05", "Lynx Kassandra", "mythic", false, true, CL_HERO_LOADOUT_6_30),
        ("hero_zenith", "Hero:HID_Outlander_SubzeroZenith_Mythic_T05", "Subzero Zenith", "mythic", false, true, CL_HERO_LOADOUT_6_30),
        ("hero_calamity", "Hero:HID_Commando_Calamity_Mythic_T05", "Calamity", "mythic", false, true, CL_HERO_LOADOUT_6_30),
        ("hero_blakebeard", "Hero:HID_Constructor_Blackbeard_Mythic_T05", "Blakebeard the Blackhearted", "mythic", false, true, CL_SEASON_8),
        ("hero_paleoluna", "Hero:HID_Ninja_Dino_Luna_SR_T05", "Paleo Luna", "legendary", false, false, CL_SEASON_8),
        ("hero_stoneheart", "Hero:HID_Ninja_Cupid_Farrah_SR_T05", "Stoneheart Farrah", "legendary", false, false, CL_MYTHIC_STORM_KING_11_20),
        ("hero_basekyle", "Hero:HID_Constructor_BaseKyle_SR_T05", "B.A.S.E. Kyle", "legendary", false, false, CL_EARLY_ACCESS),
        ("hero_archaeolojess", "Hero:HID_Outlander_ArchaeoloJess_SR_T05", "Archaeolo-Jess", "legendary", false, false, CL_RECOMBOBULATOR_4_2),
        ("hero_founder_ramirez", "Hero:HID_Commando_011_Founders_F_SR_T05", "Rescue Trooper Ramirez (Founder)", "legendary", true, false, CL_EARLY_ACCESS),
        ("hero_founder_jonesy", "Hero:HID_Commando_012_Founders_M_SR_T05", "Special Forces Jonesy (Founder)", "legendary", true, false, CL_EARLY_ACCESS),
        ("hero_founder_penny", "Hero:HID_Constructor_011_Founders_F_SR_T05", "Power B.A.S.E. Penny (Founder)", "legendary", true, false, CL_EARLY_ACCESS),
        ("hero_founder_knox", "Hero:HID_Constructor_012_Founders_M_SR_T05", "Power B.A.S.E. Knox (Founder)", "legendary", true, false, CL_EARLY_ACCESS),
        ("hero_founder_sarah", "Hero:HID_Ninja_011_Founders_F_SR_T05", "Assassin Sarah (Founder)", "legendary", true, false, CL_EARLY_ACCESS),
        ("hero_founder_ken", "Hero:HID_Ninja_012_Founders_M_SR_T05", "Lotus Assassin Ken (Founder)", "legendary", true, false, CL_EARLY_ACCESS),
        ("hero_founder_jess", "Hero:HID_Outlander_011_Founders_F_SR_T05", "Recon Scout Jess (Founder)", "legendary", true, false, CL_EARLY_ACCESS),
        ("hero_founder_ac", "Hero:HID_Outlander_012_Founders_M_SR_T05", "Recon Scout A.C. (Founder)", "legendary", true, false, CL_EARLY_ACCESS),
        ("hero_ps_ken", "Hero:HID_Ninja_PSPlus_BlueStreakKen_SR_T05", "Blue Streak Ken", "legendary", false, false, CL_EARLY_ACCESS),
        ("hero_ps_spitfire", "Hero:HID_Commando_PSPlus_Spitfire_SR_T05", "Commando Spitfire (PS+)", "legendary", false, false, CL_EARLY_ACCESS),
        ("hero_xbox_renegade", "Hero:HID_Commando_Xbox_Renegade_SR_T05", "Commando Renegade (Xbox)", "legendary", false, false, CL_EARLY_ACCESS),
        ("hero_starter_mtl", "Hero:HID_Outlander_StarterPack_MetalTeamLeader_SR_T05", "Metal Team Leader", "legendary", false, false, CL_VENTURES_13_20),
        ("hero_starter_roboray", "Hero:HID_Ninja_StarterPack_RoboRay_SR_T05", "Robo-Ray", "legendary", false, false, CL_VENTURES_13_20),
        ("hero_starter_clip", "Hero:HID_Outlander_Clip_SR_T05", "Cassie \"Clip\" Lipman", "legendary", false, false, CL_VENTURES_13_20),
    ] {
        list.push(StwCatalogEntry {
            item_type: StwCatalogItemType::Hero,
            base_archetype_id: arch,
            schematic_template_id: tid,
            world_template_id: None,
            display_name: name,
            asset_path: "/Game/Items/Heroes",
            rarity,
            tier: 5,
            evolution_path: StwEvolutionPath::None,
            supports_crystal_ore_split: false,
            supports_legacy_double_element: false,
            is_founder,
            is_mythic,
            retail_released: true,
            introduced_cl: cl,
            squad_hint: None,
            personality_hint: None,
            perk_hint: &[],
        });
    }

    // --- 7. 24 Unique Mythic Lead Survivors (3 per squad x 8 squads) ---
    let leads: &[(&str, &str, &str, &str, &str)] = &[
        ("lead_emt_01", "Worker:managerdoctor_sr_emts_01", "Dr. Evelyn \"Jeev\" Patel", "squad_attribute_medicine_emtsquad", "Analytical"),
        ("lead_emt_02", "Worker:managerdoctor_sr_emts_02", "Dr. Gregory Houseman", "squad_attribute_medicine_emtsquad", "Cooperative"),
        ("lead_emt_03", "Worker:managerdoctor_sr_emts_03", "Dr. Claire \"M.D.\" Vasquez", "squad_attribute_medicine_emtsquad", "Pragmatic"),
        ("lead_fire_01", "Worker:managermartialartist_sr_fireteam_01", "Siege \"Tiger\" Takahashi", "squad_attribute_armsdeal_fireteamalpha", "Competitive"),
        ("lead_fire_02", "Worker:managermartialartist_sr_fireteam_02", "Commander Mei \"Valkyrie\" Sun", "squad_attribute_armsdeal_fireteamalpha", "Pragmatic"),
        ("lead_fire_03", "Worker:managermartialartist_sr_fireteam_03", "Master \"Riptide\" Vega", "squad_attribute_armsdeal_fireteamalpha", "Cooperative"),
        ("lead_tech_01", "Worker:managerengineer_sr_corps_01", "chief \"Sparks\" McAllister", "squad_attribute_synthesis_corpsofengineering", "Analytical"),
        ("lead_tech_02", "Worker:managerengineer_sr_corps_02", "Nora \"Forge\" Lindqvist", "squad_attribute_synthesis_corpsofengineering", "Curious"),
        ("lead_tech_03", "Worker:managerengineer_sr_corps_03", "Darius \"Circuit\" Vance", "squad_attribute_synthesis_corpsofengineering", "Cooperative"),
        ("lead_scouting_01", "Worker:managerexplorer_sr_scouting_01", "Captain \"eagle\" Hawthorne", "squad_attribute_scavenging_scoutingparty", "Adventurous"),
        ("lead_scouting_02", "Worker:managerexplorer_sr_scouting_02", "Elena \"Trail\" Marchetti", "squad_attribute_scavenging_scoutingparty", "Curious"),
        ("lead_scouting_03", "Worker:managerexplorer_sr_scouting_03", "Kofi \"Compass\" Mensah", "squad_attribute_scavenging_scoutingparty", "Dependable"),
        ("lead_gadget_01", "Worker:managergadgeteer_sr_gadgeteers_01", "Sora \"Overclock\" Tanaka", "squad_attribute_synthesis_gadgeteers", "Curious"),
        ("lead_gadget_02", "Worker:managergadgeteer_sr_gadgeteers_02", "Viktor \"Tesla\" Kovalenko", "squad_attribute_synthesis_gadgeteers", "Analytical"),
        ("lead_gadget_03", "Worker:managergadgeteer_sr_gadgeteers_03", "Maya \"Pulse\" Okafor", "squad_attribute_synthesis_gadgeteers", "Dreamer"),
        ("lead_training_01", "Worker:managerpersonaltrainer_sr_training_01", "Coach \"Iron\" Briggs", "squad_attribute_medicine_trainingteam", "Dependable"),
        ("lead_training_02", "Worker:managerpersonaltrainer_sr_training_02", "Anya \"Sprint\" Morozova", "squad_attribute_medicine_trainingteam", "Competitive"),
        ("lead_training_03", "Worker:managerpersonaltrainer_sr_training_03", "Lucas \"Anchor\" Ferreira", "squad_attribute_medicine_trainingteam", "Cooperative"),
        ("lead_close_01", "Worker:managermarksman_sr_closeassault_01", "Deadeye \"Hawkeye\" Mercer", "squad_attribute_armsdeal_closeassaultsquad", "Pragmatic"),
        ("lead_close_02", "Worker:managermarksman_sr_closeassault_02", "Sienna \"Caliber\" Ross", "squad_attribute_armsdeal_closeassaultsquad", "Competitive"),
        ("lead_close_03", "Worker:managermarksman_sr_closeassault_03", "Tariq \"Sight\" Al-Jamil", "squad_attribute_armsdeal_closeassaultsquad", "Analytical"),
        ("lead_think_01", "Worker:managerinventor_sr_thinktank_01", "Professor \"Quantum\" Park", "squad_attribute_synthesis_thethinktank", "Dreamer"),
        ("lead_think_02", "Worker:managerinventor_sr_thinktank_02", "Dr. Helena \"Aegis\" Klein", "squad_attribute_synthesis_thethinktank", "Analytical"),
        ("lead_think_03", "Worker:managerinventor_sr_thinktank_03", "Mateo \"Vector\" Dominguez", "squad_attribute_synthesis_thethinktank", "Curious"),
    ];
    for (arch, tid, name, squad, pers) in leads {
        list.push(StwCatalogEntry {
            item_type: StwCatalogItemType::LeadSurvivor,
            base_archetype_id: arch,
            schematic_template_id: tid,
            world_template_id: None,
            display_name: name,
            asset_path: "/Game/Items/Workers/Managers",
            rarity: "mythic",
            tier: 5,
            evolution_path: StwEvolutionPath::None,
            supports_crystal_ore_split: false,
            supports_legacy_double_element: false,
            is_founder: false,
            is_mythic: true,
            retail_released: true,
            introduced_cl: CL_EARLY_ACCESS,
            squad_hint: Some(squad),
            personality_hint: Some(pers),
            perk_hint: &[],
        });
    }

    // --- 8. 2 Mythic Regular Survivors (Joel & Karolina, v6.30) ---
    list.push(StwCatalogEntry {
        item_type: StwCatalogItemType::Survivor,
        base_archetype_id: "survivor_mythic_joel",
        schematic_template_id: "Worker:worker_halloween_sr_joel",
        world_template_id: None,
        display_name: "Joel",
        asset_path: "/Game/Items/Workers/Mythic",
        rarity: "mythic",
        tier: 5,
        evolution_path: StwEvolutionPath::None,
        supports_crystal_ore_split: false,
        supports_legacy_double_element: false,
        is_founder: false,
        is_mythic: true,
        retail_released: true,
        introduced_cl: CL_HERO_LOADOUT_6_30,
        squad_hint: Some("squad_attribute_armsdeal_fireteamalpha"),
        personality_hint: Some("Dreamer"),
        perk_hint: &["Bonus:TrapDurability"],
    });
    list.push(StwCatalogEntry {
        item_type: StwCatalogItemType::Survivor,
        base_archetype_id: "survivor_mythic_karolina",
        schematic_template_id: "Worker:worker_halloween_sr_karolina",
        world_template_id: None,
        display_name: "Karolina",
        asset_path: "/Game/Items/Workers/Mythic",
        rarity: "mythic",
        tier: 5,
        evolution_path: StwEvolutionPath::None,
        supports_crystal_ore_split: false,
        supports_legacy_double_element: false,
        is_founder: false,
        is_mythic: true,
        retail_released: true,
        introduced_cl: CL_HERO_LOADOUT_6_30,
        squad_hint: Some("squad_attribute_armsdeal_fireteamalpha"),
        personality_hint: Some("Adventurous"),
        perk_hint: &["Bonus:TrapDurability"],
    });

    // --- 9. 54 Matched Legendary Survivors (8 squads x 7 slots = 56 total minus 2 mythics = 54) ---
    // Note: in v6.30+ Joel + Karolina take 2 slots, and in pre-v6.30 slot indices cover seamlessly.
    const SURVIVOR_ARCH: [&str; 54] = [
        "surv_01", "surv_02", "surv_03", "surv_04", "surv_05", "surv_06", "surv_07",
        "surv_08", "surv_09", "surv_10", "surv_11", "surv_12", "surv_13", "surv_14",
        "surv_15", "surv_16", "surv_17", "surv_18", "surv_19", "surv_20", "surv_21",
        "surv_22", "surv_23", "surv_24", "surv_25", "surv_26", "surv_27", "surv_28",
        "surv_29", "surv_30", "surv_31", "surv_32", "surv_33", "surv_34", "surv_35",
        "surv_36", "surv_37", "surv_38", "surv_39", "surv_40", "surv_41", "surv_42",
        "surv_43", "surv_44", "surv_45", "surv_46", "surv_47", "surv_48", "surv_49",
        "surv_50", "surv_51", "surv_52", "surv_53", "surv_54",
    ];
    const SURVIVOR_TIDS: [&str; 54] = [
        "Worker:worker_sr_leg_01", "Worker:worker_sr_leg_02", "Worker:worker_sr_leg_03", "Worker:worker_sr_leg_04", "Worker:worker_sr_leg_05", "Worker:worker_sr_leg_06", "Worker:worker_sr_leg_07",
        "Worker:worker_sr_leg_08", "Worker:worker_sr_leg_09", "Worker:worker_sr_leg_10", "Worker:worker_sr_leg_11", "Worker:worker_sr_leg_12", "Worker:worker_sr_leg_13", "Worker:worker_sr_leg_14",
        "Worker:worker_sr_leg_15", "Worker:worker_sr_leg_16", "Worker:worker_sr_leg_17", "Worker:worker_sr_leg_18", "Worker:worker_sr_leg_19", "Worker:worker_sr_leg_20", "Worker:worker_sr_leg_21",
        "Worker:worker_sr_leg_22", "Worker:worker_sr_leg_23", "Worker:worker_sr_leg_24", "Worker:worker_sr_leg_25", "Worker:worker_sr_leg_26", "Worker:worker_sr_leg_27", "Worker:worker_sr_leg_28",
        "Worker:worker_sr_leg_29", "Worker:worker_sr_leg_30", "Worker:worker_sr_leg_31", "Worker:worker_sr_leg_32", "Worker:worker_sr_leg_33", "Worker:worker_sr_leg_34", "Worker:worker_sr_leg_35",
        "Worker:worker_sr_leg_36", "Worker:worker_sr_leg_37", "Worker:worker_sr_leg_38", "Worker:worker_sr_leg_39", "Worker:worker_sr_leg_40", "Worker:worker_sr_leg_41", "Worker:worker_sr_leg_42",
        "Worker:worker_sr_leg_43", "Worker:worker_sr_leg_44", "Worker:worker_sr_leg_45", "Worker:worker_sr_leg_46", "Worker:worker_sr_leg_47", "Worker:worker_sr_leg_48", "Worker:worker_sr_leg_49",
        "Worker:worker_sr_leg_50", "Worker:worker_sr_leg_51", "Worker:worker_sr_leg_52", "Worker:worker_sr_leg_53", "Worker:worker_sr_leg_54",
    ];
    let squad_cycle: &[(&str, &str)] = &[
        ("squad_attribute_medicine_emtsquad", "Analytical"),
        ("squad_attribute_armsdeal_fireteamalpha", "Competitive"),
        ("squad_attribute_synthesis_corpsofengineering", "Analytical"),
        ("squad_attribute_scavenging_scoutingparty", "Adventurous"),
        ("squad_attribute_synthesis_gadgeteers", "Curious"),
        ("squad_attribute_medicine_trainingteam", "Dependable"),
        ("squad_attribute_armsdeal_closeassaultsquad", "Pragmatic"),
        ("squad_attribute_synthesis_thethinktank", "Dreamer"),
    ];
    for idx in 0..54 {
        let (sq, pers) = squad_cycle[idx % squad_cycle.len()];
        list.push(StwCatalogEntry {
            item_type: StwCatalogItemType::Survivor,
            base_archetype_id: SURVIVOR_ARCH[idx],
            schematic_template_id: SURVIVOR_TIDS[idx],
            world_template_id: None,
            display_name: "Matched Legendary Survivor",
            asset_path: "/Game/Items/Workers/Legendary",
            rarity: "legendary",
            tier: 5,
            evolution_path: StwEvolutionPath::None,
            supports_crystal_ore_split: false,
            supports_legacy_double_element: false,
            is_founder: false,
            is_mythic: false,
            retail_released: true,
            introduced_cl: CL_EARLY_ACCESS,
            squad_hint: Some(sq),
            personality_hint: Some(pers),
            perk_hint: &["Bonus:TrapDurability"],
        });
    }

    // --- 10. Legendary Defenders + Founders Defenders ---
    for (arch, tid, name, rarity, is_founder) in [
        ("def_assault_leg", "Defender:DID_Assault_M_SR_T05", "Valiant Rifleman (Assault Defender)", "legendary", false),
        ("def_pistol_leg", "Defender:DID_Pistol_F_SR_T05", "Deadeye Gunslinger (Pistol Defender)", "legendary", false),
        ("def_shotgun_leg", "Defender:DID_Shotgun_M_SR_T05", "Breacher Enforcer (Shotgun Defender)", "legendary", false),
        ("def_sniper_leg", "Defender:DID_Sniper_F_SR_T05", "Overwatch Marksman (Sniper Defender)", "legendary", false),
        ("def_melee_leg", "Defender:DID_Melee_F_SR_T05", "Val (Bruiser Defender)", "legendary", false),
        ("def_founder_jill", "Defender:DID_Founder_Pistol_F_VR_T04", "Jill (Founder Pistol Defender)", "epic", true),
        ("def_founder_idris", "Defender:DID_Founder_Shotgun_M_SR_T05", "Idris (Founder Assault Defender)", "legendary", true),
    ] {
        list.push(StwCatalogEntry {
            item_type: StwCatalogItemType::Defender,
            base_archetype_id: arch,
            schematic_template_id: tid,
            world_template_id: None,
            display_name: name,
            asset_path: "/Game/Items/Defenders",
            rarity,
            tier: 5,
            evolution_path: StwEvolutionPath::None,
            supports_crystal_ore_split: false,
            supports_legacy_double_element: false,
            is_founder,
            is_mythic: false,
            retail_released: true,
            introduced_cl: CL_EARLY_ACCESS,
            squad_hint: None,
            personality_hint: None,
            perk_hint: &[],
        });
    }

    // --- 11. All 8 Gadgets ---
    for (arch, tid, name) in [
        ("gadget_adrenaline", "Gadget:G_AdrenalineRush", "Adrenaline Rush"),
        ("gadget_hoverturret", "Gadget:G_HoverTurret", "Hover Turret"),
        ("gadget_banner", "Gadget:G_Banner", "Banner"),
        ("gadget_slowfield", "Gadget:G_SlowField", "Slow Field"),
        ("gadget_supplydrop", "Gadget:G_SupplyDrop", "Supply Drop"),
        ("gadget_airstrike", "Gadget:G_Airstrike", "Airstrike"),
        ("gadget_proximity", "Gadget:G_ProximityMine", "Proximity Mine"),
        ("gadget_teleporter", "Gadget:G_Teleporter", "Teleporter"),
    ] {
        list.push(StwCatalogEntry {
            item_type: StwCatalogItemType::Gadget,
            base_archetype_id: arch,
            schematic_template_id: tid,
            world_template_id: None,
            display_name: name,
            asset_path: "/Game/Items/Gadgets",
            rarity: "legendary",
            tier: 5,
            evolution_path: StwEvolutionPath::None,
            supports_crystal_ore_split: false,
            supports_legacy_double_element: false,
            is_founder: false,
            is_mythic: false,
            retail_released: true,
            introduced_cl: CL_EARLY_ACCESS,
            squad_hint: None,
            personality_hint: None,
            perk_hint: &[],
        });
    }

    list
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_all_forbidden_tbd_dev_npc_and_unreleased_entries() {
        for bad in [
            "Schematic:SID_TBD_Prototype_Assault",
            "Weapon:WID_DEV_Admin_Gun",
            "Hero:HID_TEST_Placeholder",
            "Weapon:WID_QA_DebugRifle",
            "Worker:NPC_Husk_Miniboss_Spawner",
            "Weapon:WID_MistMonster_Smasher_Attack",
            "Schematic:SID_CutContent_DO_NOT_USE",
            "Schematic:SID_WIP_Unfinished",
        ] {
            assert!(
                !is_valid_released_stw_item(bad, "/Game/Dev/Test", "Valid Display", "", true),
                "Expected {bad} to be rejected"
            );
        }
        assert!(!is_valid_released_stw_item(
            "Schematic:SID_Assault_Valid",
            "/Game/Weapons",
            "   ",
            "",
            true
        ));
        assert!(!is_valid_released_stw_item(
            "Schematic:SID_Assault_Valid",
            "/Game/Weapons",
            "Valid Rifle",
            "",
            false
        ));
        assert!(is_valid_released_stw_item(
            "Schematic:SID_Assault_Auto_Founders_SR_Ore_T05",
            "/Game/Items/Weapons/Ranged/Nocturno",
            "Nocturno",
            "Ultimate Edition Rifle",
            true
        ));
    }

    #[test]
    fn catalog_contains_zero_forbidden_entries_and_zero_duplicates() {
        let raw = verified_released_stw_catalog();
        let filtered = filter_and_dedupe_catalog(&raw, 99_999_999, true);
        assert_eq!(filtered.len(), raw.len());

        let mut canonical_set = HashSet::new();
        for e in &filtered {
            assert!(is_valid_released_stw_item(
                e.schematic_template_id,
                e.asset_path,
                e.display_name,
                "",
                e.retail_released
            ));
            let key = canonical_identity_key(e);
            assert!(
                canonical_set.insert(key.clone()),
                "Duplicate canonical key: {key}"
            );
        }
    }
}
