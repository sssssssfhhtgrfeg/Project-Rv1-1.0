use crate::stw::catalog_filter::{
    canonical_identity_key, deterministic_stw_guid, filter_and_dedupe_catalog,
    verified_released_stw_catalog, StwCatalogEntry, StwCatalogItemType,
};
use crate::stw::era_adapter::{adapt_profile_for_client, resolve_stw_era, StwEraContext};
use chrono::Utc;
use project_r_shared::{AccountVault, McpItem, McpProfileId};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

pub const MAX_BACKPACK_SLOTS: usize = 240;
pub const MAX_STORAGE_SLOTS: usize = 160;

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StwMaxInventoryRequest {
    #[serde(default)]
    pub account_id: Option<String>,
    #[serde(default = "default_tier_mode")]
    pub tier_mode: String, // "auto_era_max" | "pl_130" | "pl_144"
    #[serde(default = "default_perk_mode")]
    pub perk_mode: String, // "standard_godroll" | "legacy_double_element" | "modded_6x_godroll"
    #[serde(default = "default_true")]
    pub include_founders: bool,
    #[serde(default = "default_true")]
    pub fill_backpack: bool,
    #[serde(default = "default_true")]
    pub fill_storage: bool,
    #[serde(default)]
    pub build_version: Option<String>,
}

fn default_tier_mode() -> String {
    "auto_era_max".to_string()
}

fn default_perk_mode() -> String {
    "standard_godroll".to_string()
}

fn default_true() -> bool {
    true
}

fn build_alterations_for_entry(entry: &StwCatalogEntry, perk_mode: &str) -> Vec<String> {
    if entry.perk_hint.is_empty() {
        return Vec::new();
    }
    if matches!(
        entry.item_type,
        StwCatalogItemType::RangedWeapon | StwCatalogItemType::MeleeWeapon
    ) {
        match perk_mode {
            "legacy_double_element" if entry.supports_legacy_double_element => {
                return vec![
                    "Alteration:AID_Att_Element_Fire_T05".to_string(),
                    "Alteration:AID_Att_Element_Energy_T05".to_string(),
                    "Alteration:AID_Att_CriticalChance_T05".to_string(),
                    "Alteration:AID_Att_CriticalDamage_T05".to_string(),
                    "Alteration:AID_Att_CriticalDamage_T05".to_string(),
                    "Alteration:AID_Att_Conditional_Affliction_T05".to_string(),
                ];
            }
            "modded_6x_godroll" => {
                let primary = if entry.item_type == StwCatalogItemType::MeleeWeapon {
                    "Alteration:AID_Att_Melee_AttackSpeed_T05"
                } else {
                    "Alteration:AID_Att_CriticalDamage_T05"
                };
                return vec![
                    primary.to_string(),
                    primary.to_string(),
                    primary.to_string(),
                    primary.to_string(),
                    primary.to_string(),
                    primary.to_string(),
                ];
            }
            _ => {}
        }
    }
    entry.perk_hint.iter().map(|s| (*s).to_string()).collect()
}

fn build_legacy_alterations(entry: &StwCatalogEntry) -> Vec<String> {
    if entry.supports_legacy_double_element {
        vec![
            "Alteration:AID_Att_Element_Fire_T05".to_string(),
            "Alteration:AID_Att_Element_Water_T05".to_string(),
            "Alteration:AID_Att_CriticalChance_T05".to_string(),
            "Alteration:AID_Att_CriticalDamage_T05".to_string(),
            "Alteration:AID_Att_Damage_T05".to_string(),
        ]
    } else {
        entry.perk_hint.iter().map(|s| (*s).to_string()).collect()
    }
}

fn effective_limits(tier_mode: &str, era: &StwEraContext) -> (u32, u32, u32) {
    match tier_mode {
        "pl_130" => (131, 50, 130),
        "pl_144" => (145, 60, 144),
        _ => (era.max_account_pl, era.max_schematic_level, era.max_item_pl),
    }
}

fn max_crafting_materials() -> &'static [(&'static str, &'static str, i64)] {
    &[
        ("Ingredient:Ingredient_Crystal_Sunbeam", "Sunbeam Crystal", 999),
        ("Ingredient:Ingredient_Ore_Brightcore", "Brightcore Ore", 999),
        ("Ingredient:Ingredient_Crystal_Shadowshard", "Shadowshard Crystal", 999),
        ("Ingredient:Ingredient_Ore_Obsidian", "Obsidian Ore", 999),
        ("Ingredient:Ingredient_Ore_Malachite", "Malachite Ore", 999),
        ("Ingredient:Ingredient_Ore_Silver", "Silver Ore", 999),
        ("Ingredient:Ingredient_Ore_Copper", "Copper Ore", 999),
        ("Ingredient:Ingredient_Mechanical_Parts_T05", "Efficient Mechanical Parts", 999),
        ("Ingredient:Ingredient_Mechanical_Parts_T04", "Sleek Mechanical Parts", 999),
        ("Ingredient:Ingredient_Mechanical_Parts_T03", "Sturdy Mechanical Parts", 999),
        ("Ingredient:Ingredient_Mechanical_Parts_T02", "Simple Mechanical Parts", 999),
        ("Ingredient:Ingredient_Mechanical_Parts_T01", "Rusty Mechanical Parts", 999),
        ("Ingredient:Ingredient_Mineral_Powder_T05", "Oxidized Mineral Powder", 999),
        ("Ingredient:Ingredient_Mineral_Powder_T04", "Char-Black Mineral Powder", 999),
        ("Ingredient:Ingredient_Mineral_Powder_T03", "Fine-Grain Mineral Powder", 999),
        ("Ingredient:Ingredient_Twine_T05", "Carved Twine", 999),
        ("Ingredient:Ingredient_Twine_T04", "Peaky Twine", 999),
        ("Ingredient:Ingredient_Twine_T03", "Sturdy Twine", 999),
        ("Ingredient:Ingredient_Active_Powercell", "Active Powercell", 999),
        ("Ingredient:Ingredient_Battery", "Batteries", 999),
        ("Ingredient:Ingredient_Quartz", "Quartz Crystal", 999),
        ("Ingredient:Ingredient_Coal", "Coal", 999),
        ("Ingredient:Ingredient_Planks", "Planks", 999),
        ("Ingredient:Ingredient_Rough_Ore", "Rough Ore", 999),
        ("Ingredient:Ingredient_Fibrous_Herbs", "Fibrous Herbs", 999),
        ("Ingredient:Ingredient_Nuts_And_Bolts", "Nuts 'n' Bolts", 999),
        ("Ingredient:Ingredient_Flower_Petals", "Flower Petals", 999),
        ("Ingredient:Ingredient_Resin", "Adhesive Resin", 999),
        ("Ingredient:Ingredient_Bacon", "Bacon", 999),
        ("Ingredient:Ingredient_Rotating_Gizmo", "Rotating Gizmo", 999),
        ("Ingredient:Ingredient_Blast_Powder", "Blast Powder", 999),
        ("Ingredient:Ingredient_Duct_Tape", "Duct Tape", 999),
        ("WorldItem:WoodItemData", "Wood", 5000),
        ("WorldItem:StoneItemData", "Stone", 5000),
        ("WorldItem:MetalItemData", "Metal", 5000),
    ]
}

fn fill_world_profile_capped(
    items: &mut std::collections::BTreeMap<String, McpItem>,
    account_id: &str,
    profile_id: &str,
    slot_cap: usize,
    crafted_entries: &[&StwCatalogEntry],
    item_level: u32,
    item_pl: u32,
    perk_mode: &str,
) {
    // 1. Crafting materials + Wood/Stone/Metal stacks first
    for (tid, label, qty) in max_crafting_materials() {
        if items.len() >= slot_cap {
            break;
        }
        let guid = deterministic_stw_guid(account_id, profile_id, tid, false);
        if items.contains_key(&guid) || items.len() < slot_cap {
            items.insert(
                guid,
                McpItem {
                    template_id: (*tid).to_string(),
                    attributes: json!({
                        "display_name": label,
                        "item_seen": true,
                        "stack_max": true,
                        "introduced_cl": 3_532_353u64
                    }),
                    quantity: *qty,
                },
            );
        }
    }

    // 2. Pre-crafted Weapons & 200x Trap stacks up to slot_cap
    for entry in crafted_entries {
        if items.len() >= slot_cap {
            break;
        }
        let Some(world_tid) = entry.world_template_id.or(if entry.item_type == StwCatalogItemType::Trap {
            Some(entry.schematic_template_id)
        } else {
            None
        }) else {
            continue;
        };
        let key = format!("crafted:{}", canonical_identity_key(entry));
        let guid = deterministic_stw_guid(account_id, profile_id, &key, false);
        if !items.contains_key(&guid) && items.len() >= slot_cap {
            continue;
        }
        let qty = if entry.item_type == StwCatalogItemType::Trap {
            200
        } else {
            1
        };
        let alts = build_alterations_for_entry(entry, perk_mode);
        items.insert(
            guid,
            McpItem {
                template_id: world_tid.to_string(),
                attributes: json!({
                    "display_name": entry.display_name,
                    "level": item_level,
                    "power_level": item_pl,
                    "tier": if item_level > 50 { 6 } else { 5 },
                    "max_durability": 1.0,
                    "durability": 1.0,
                    "alterations": alts,
                    "legacy_alterations": build_legacy_alterations(entry),
                    "perk_mode": perk_mode,
                    "introduced_cl": entry.introduced_cl,
                    "item_seen": true
                }),
                quantity: qty,
            },
        );
    }
}

/// Applies the complete All-in-One Save the World Max Inventory deterministically.
/// - 100% idempotent via UUIDv5 item instance GUIDs.
/// - Enforces strict zero-TBD / zero-unreleased / zero-duplicate catalog filtering.
/// - Separates Collection Book GUIDs into `collection_book_schematics0` & `collection_book_people0`.
/// - Enforces `<= 240` Backpack (`theater0`) and `<= 160` Storage (`outpost0`) slot caps.
/// - Stamps `vault.stw_max_applied = true` to lock out Online Progression commits (`403`).
pub fn apply_stw_max_inventory(
    vault: &mut AccountVault,
    req: &StwMaxInventoryRequest,
) -> Result<Value, String> {
    let build_ver = req.build_version.as_deref().unwrap_or("44.10");
    let era = resolve_stw_era(build_ver);
    let tier_mode = match req.tier_mode.trim().to_ascii_lowercase().as_str() {
        "pl_130" | "130" => "pl_130",
        "pl_144" | "144" => "pl_144",
        _ => "auto_era_max",
    };
    let perk_mode = match req.perk_mode.trim().to_ascii_lowercase().as_str() {
        "legacy_double_element" | "double_element" | "legacy" => "legacy_double_element",
        "modded_6x_godroll" | "modded_6x" | "6x" => "modded_6x_godroll",
        _ => "standard_godroll",
    };

    let (target_account_pl, target_item_level, target_item_pl) = effective_limits(tier_mode, &era);
    let catalog = verified_released_stw_catalog();
    let max_filter_cl = if tier_mode == "pl_144" {
        99_999_999
    } else if tier_mode == "pl_130" {
        13_500_000
    } else {
        era.client_cl.max(3_532_353)
    };
    let filtered = filter_and_dedupe_catalog(&catalog, max_filter_cl, req.include_founders);

    let now = Utc::now();
    let account_id = vault.account_id.clone();

    let mut schematics_count = 0usize;
    let mut heroes_count = 0usize;
    let mut survivors_count = 0usize;
    let mut defenders_count = 0usize;
    let mut gadgets_count = 0usize;
    let mut squad_slots_used = std::collections::HashMap::<&str, usize>::new();

    if let Some(camp) = vault.profiles.get_mut("campaign") {
        // Populate canonical released catalog items deterministically via UUIDv5
        for entry in &filtered {
            let key = canonical_identity_key(entry);
            let guid = deterministic_stw_guid(&account_id, "campaign", &key, false);
            let alts = build_alterations_for_entry(entry, perk_mode);

            let mut attrs = json!({
                "display_name": entry.display_name,
                "canonical_key": key,
                "level": target_item_level,
                "power_level": target_item_pl,
                "tier": if target_item_level > 50 { 6 } else { 5 },
                "rarity": entry.rarity,
                "evolution_path": entry.evolution_path.as_str(),
                "supercharged": if target_item_level > 50 { 5 } else { 0 },
                "max_level_bonus": if target_item_level > 50 { 5 } else { 0 },
                "max_power_level": target_item_pl,
                "is_founder": entry.is_founder,
                "is_mythic": entry.is_mythic,
                "perk_mode": perk_mode,
                "alterations": alts,
                "legacy_alterations": build_legacy_alterations(entry),
                "introduced_cl": entry.introduced_cl,
                "item_seen": true
            });

            if matches!(
                entry.item_type,
                StwCatalogItemType::LeadSurvivor | StwCatalogItemType::Survivor
            ) {
                if let (Some(obj), Some(sq)) = (attrs.as_object_mut(), entry.squad_hint) {
                    let slot_idx = squad_slots_used.entry(sq).or_insert(0);
                    if entry.item_type == StwCatalogItemType::LeadSurvivor {
                        // First lead of each squad takes slot 0
                        if !camp.items.values().any(|it| {
                            it.attributes.get("squad_id").and_then(Value::as_str) == Some(sq)
                                && it.attributes.get("squad_slot_idx").and_then(Value::as_u64) == Some(0)
                        }) {
                            obj.insert("squad_id".to_string(), json!(sq));
                            obj.insert("squad_slot_idx".to_string(), json!(0));
                        }
                    } else if *slot_idx < 7 {
                        *slot_idx += 1;
                        obj.insert("squad_id".to_string(), json!(sq));
                        obj.insert("squad_slot_idx".to_string(), json!(*slot_idx));
                    }
                    if let Some(pers) = entry.personality_hint {
                        obj.insert("personality".to_string(), json!(pers));
                    }
                }
            }

            camp.items.insert(
                guid,
                McpItem {
                    template_id: entry.schematic_template_id.to_string(),
                    attributes: attrs,
                    quantity: 1,
                },
            );

            match entry.item_type {
                StwCatalogItemType::RangedWeapon
                | StwCatalogItemType::MeleeWeapon
                | StwCatalogItemType::Trap => schematics_count += 1,
                StwCatalogItemType::Hero => heroes_count += 1,
                StwCatalogItemType::LeadSurvivor | StwCatalogItemType::Survivor => {
                    survivors_count += 1
                }
                StwCatalogItemType::Defender => defenders_count += 1,
                StwCatalogItemType::Gadget => gadgets_count += 1,
                _ => {}
            }
        }

        // Campaign Account Resources (Evo/Perk/Gold/X-Ray/XP/Superchargers/Vouchers)
        let resources: &[(&str, i64, u64)] = &[
            ("AccountResource:PureDropOfRain", 999_999, 3_532_353),
            ("AccountResource:LightningInABottle", 999_999, 3_532_353),
            ("AccountResource:EyeOfTheStorm", 999_999, 3_532_353),
            ("AccountResource:StormShard", 999_999, 3_532_353),
            ("AccountResource:RePerk", 999_999, 4_120_000),
            ("AccountResource:PerkUp_Rare", 999_999, 4_120_000),
            ("AccountResource:PerkUp_Epic", 999_999, 4_120_000),
            ("AccountResource:PerkUp_Legendary", 999_999, 4_120_000),
            ("AccountResource:EventCurrency_Scaling", 999_999, 3_532_353),
            ("AccountResource:XRayTickets", 999_999, 13_800_000),
            ("AccountResource:HeroXP", 99_999_999, 3_532_353),
            ("AccountResource:SchematicXP", 99_999_999, 3_532_353),
            ("AccountResource:PersonnelXP", 99_999_999, 3_532_353),
            ("AccountResource:WeaponSupercharger", 9_999, 13_800_000),
            ("AccountResource:HeroSupercharger", 9_999, 13_800_000),
            ("AccountResource:SurvivorSupercharger", 9_999, 13_800_000),
            ("AccountResource:TrapSupercharger", 9_999, 13_800_000),
            ("AccountResource:Voucher_WeaponResearch", 9_999, 13_800_000),
            ("AccountResource:Voucher_HeroRecruitment", 9_999, 13_800_000),
            ("AccountResource:CoreRePerk", 9_999, 13_800_000),
            ("AccountResource:VenturesCurrency", 999_999, 13_800_000),
        ];
        for (tid, qty, cl) in resources {
            let guid = deterministic_stw_guid(&account_id, "campaign", tid, false);
            camp.items.insert(
                guid,
                McpItem {
                    template_id: (*tid).to_string(),
                    attributes: json!({ "item_seen": true, "introduced_cl": cl }),
                    quantity: *qty,
                },
            );
        }

        // 9 Hero Loadout Presets (v8.00+)
        for preset_idx in 1..=9 {
            let loadout_key = format!("CampaignHeroLoadout:campaign_loadout_{preset_idx}");
            let guid = deterministic_stw_guid(&account_id, "campaign", &loadout_key, false);
            camp.items.insert(
                guid,
                McpItem {
                    template_id: loadout_key,
                    attributes: json!({
                        "loadout_index": preset_idx - 1,
                        "loadout_name": format!("Max Loadout #{preset_idx}"),
                        "commander_hero": "Hero:HID_Commando_013_Mythic_T05",
                        "team_perk": "TeamPerk:T_BlastFromThePast",
                        "support_team": [
                            "Hero:HID_Ninja_Dino_Luna_SR_T05",
                            "Hero:HID_Ninja_Cupid_Farrah_SR_T05",
                            "Hero:HID_Constructor_BaseKyle_SR_T05",
                            "Hero:HID_Outlander_ArchaeoloJess_SR_T05",
                            "Hero:HID_Commando_Calamity_Mythic_T05"
                        ],
                        "gadgets": ["Gadget:G_AdrenalineRush", "Gadget:G_HoverTurret"],
                        "introduced_cl": 5_200_000u64
                    }),
                    quantity: 1,
                },
            );
        }

        // Founder Access Token
        let token_guid = deterministic_stw_guid(&account_id, "campaign", "Token:campaignaccess", false);
        camp.items.insert(
            token_guid,
            McpItem {
                template_id: "Token:campaignaccess".to_string(),
                attributes: json!({
                    "founder": req.include_founders,
                    "edition": if req.include_founders { "Ultimate" } else { "Standard" },
                    "introduced_cl": 3_532_353u64
                }),
                quantity: 1,
            },
        );

        camp.stats = json!({
            "attributes": {
                "homebase_name": "Project R Max Command",
                "level": 310,
                "commander_level": 310,
                "power_level": target_account_pl,
                "backpack_slots": MAX_BACKPACK_SLOTS,
                "storage_slots": MAX_STORAGE_SLOTS,
                "pickaxe_level": 8,
                "twine_peaks_unlocked": true,
                "all_missions_playable": true,
                "ventures_level": 50,
                "ssd_completed": {
                    "stonewood": 10,
                    "plankerton": 10,
                    "canny_valley": 10,
                    "twine_peaks": 10
                },
                "unlocked_zones": [
                    "Stonewood", "Plankerton", "Canny Valley", "Twine Peaks",
                    "PL160_4Player", "MythicStormKing", "Dungeons", "Frostnite",
                    "HitTheRoad", "SurviveTheStorm", "HordeBash", "Ventures"
                ],
                "research_levels": {
                    "fortitude": 120,
                    "offense": 120,
                    "resistance": 120,
                    "tech": 120
                }
            }
        });
        camp.rvn += 1;
        camp.command_revision += 1;
        camp.updated = now;
    }

    // Collection Book Profiles (strictly isolated via `cb:` UUIDv5 prefix)
    if let Some(cb_schem) = vault.profiles.get_mut("collection_book_schematics0") {
        for entry in filtered.iter().filter(|e| {
            matches!(
                e.item_type,
                StwCatalogItemType::RangedWeapon
                    | StwCatalogItemType::MeleeWeapon
                    | StwCatalogItemType::Trap
            )
        }) {
            let key = canonical_identity_key(entry);
            let cb_guid =
                deterministic_stw_guid(&account_id, "collection_book_schematics0", &key, true);
            cb_schem.items.insert(
                cb_guid,
                McpItem {
                    template_id: entry.schematic_template_id.to_string(),
                    attributes: json!({
                        "collection_book_slotted": true,
                        "level": target_item_level,
                        "power_level": target_item_pl,
                        "introduced_cl": entry.introduced_cl
                    }),
                    quantity: 1,
                },
            );
        }
        cb_schem.stats = json!({
            "attributes": {
                "collection_book_level": 1000,
                "max_level_rewards_unlocked": true
            }
        });
        cb_schem.rvn += 1;
        cb_schem.command_revision += 1;
        cb_schem.updated = now;
    }

    if let Some(cb_people) = vault.profiles.get_mut("collection_book_people0") {
        for entry in filtered.iter().filter(|e| {
            matches!(
                e.item_type,
                StwCatalogItemType::Hero
                    | StwCatalogItemType::LeadSurvivor
                    | StwCatalogItemType::Survivor
                    | StwCatalogItemType::Defender
            )
        }) {
            let key = canonical_identity_key(entry);
            let cb_guid =
                deterministic_stw_guid(&account_id, "collection_book_people0", &key, true);
            cb_people.items.insert(
                cb_guid,
                McpItem {
                    template_id: entry.schematic_template_id.to_string(),
                    attributes: json!({
                        "collection_book_slotted": true,
                        "level": target_item_level,
                        "power_level": target_item_pl,
                        "introduced_cl": entry.introduced_cl
                    }),
                    quantity: 1,
                },
            );
        }
        cb_people.stats = json!({
            "attributes": {
                "collection_book_level": 1000,
                "max_level_rewards_unlocked": true
            }
        });
        cb_people.rvn += 1;
        cb_people.command_revision += 1;
        cb_people.updated = now;
    }

    // Slot-capped Backpack (`theater0`, <= 240)
    if req.fill_backpack {
        if let Some(theater) = vault.profiles.get_mut("theater0") {
            fill_world_profile_capped(
                &mut theater.items,
                &account_id,
                "theater0",
                MAX_BACKPACK_SLOTS,
                &filtered,
                target_item_level,
                target_item_pl,
                perk_mode,
            );
            if theater.items.len() > MAX_BACKPACK_SLOTS {
                let overflow: Vec<String> = theater
                    .items
                    .keys()
                    .skip(MAX_BACKPACK_SLOTS)
                    .cloned()
                    .collect();
                for k in overflow {
                    theater.items.remove(&k);
                }
            }
            theater.rvn += 1;
            theater.command_revision += 1;
            theater.updated = now;
        }
    }

    // Slot-capped Storage (`outpost0`, <= 160)
    if req.fill_storage {
        if let Some(outpost) = vault.profiles.get_mut("outpost0") {
            fill_world_profile_capped(
                &mut outpost.items,
                &account_id,
                "outpost0",
                MAX_STORAGE_SLOTS,
                &filtered,
                target_item_level,
                target_item_pl,
                perk_mode,
            );
            if outpost.items.len() > MAX_STORAGE_SLOTS {
                let overflow: Vec<String> = outpost
                    .items
                    .keys()
                    .skip(MAX_STORAGE_SLOTS)
                    .cloned()
                    .collect();
                for k in overflow {
                    outpost.items.remove(&k);
                }
            }
            outpost.rvn += 1;
            outpost.command_revision += 1;
            outpost.updated = now;
        }
    }

    // Stamp account sandbox isolation flags
    vault.stw_power_level = target_account_pl;
    vault.stw_twine_peaks_unlocked = true;
    vault.stw_max_applied = true;
    vault.stw_tier_mode = tier_mode.to_string();
    vault.stw_perk_mode = perk_mode.to_string();
    vault.stw_include_founders = req.include_founders;
    vault.updated_at = now;

    let backpack_used = vault
        .profiles
        .get("theater0")
        .map(|p| p.items.len())
        .unwrap_or(0);
    let storage_used = vault
        .profiles
        .get("outpost0")
        .map(|p| p.items.len())
        .unwrap_or(0);

    Ok(json!({
        "ok": true,
        "accountId": account_id,
        "buildVersion": era.raw_build,
        "clientCl": era.client_cl,
        "powerLevel": target_account_pl,
        "itemPowerLevel": target_item_pl,
        "tierMode": tier_mode,
        "perkMode": perk_mode,
        "includeFounders": req.include_founders,
        "sandboxLocked": true,
        "counts": {
            "schematics": schematics_count,
            "heroes": heroes_count,
            "survivors": survivors_count,
            "defenders": defenders_count,
            "gadgets": gadgets_count,
            "backpackSlots": backpack_used,
            "backpackCap": MAX_BACKPACK_SLOTS,
            "storageSlots": storage_used,
            "storageCap": MAX_STORAGE_SLOTS
        }
    }))
}

pub fn reset_stw_inventory(vault: &mut AccountVault) -> Value {
    let now = Utc::now();
    for pid in [
        "campaign",
        "theater0",
        "outpost0",
        "collection_book_schematics0",
        "collection_book_people0",
    ] {
        if let Some(p) = vault.profiles.get_mut(pid) {
            p.items.clear();
            p.rvn += 1;
            p.command_revision += 1;
            p.updated = now;
        }
    }
    vault.stw_power_level = 1;
    vault.stw_max_applied = false;
    vault.stw_tier_mode = "auto_era_max".to_string();
    vault.stw_perk_mode = "standard_godroll".to_string();
    vault.updated_at = now;
    json!({
        "ok": true,
        "accountId": vault.account_id,
        "sandboxLocked": false,
        "resetProfiles": [
            "campaign",
            "theater0",
            "outpost0",
            "collection_book_schematics0",
            "collection_book_people0"
        ]
    })
}

pub fn apply_stw_drop_pack(vault: &mut AccountVault, preset: &str) -> Result<Value, String> {
    let now = Utc::now();
    let account_id = vault.account_id.clone();
    let catalog = verified_released_stw_catalog();
    let clean = filter_and_dedupe_catalog(&catalog, 99_999_999, true);
    let wanted: Vec<&StwCatalogEntry> = match preset.trim().to_ascii_lowercase().as_str() {
        "msk" | "mythics" => clean.into_iter().filter(|e| e.is_mythic).collect(),
        "founders" => clean.into_iter().filter(|e| e.is_founder).collect(),
        "traps" => clean
            .into_iter()
            .filter(|e| e.item_type == StwCatalogItemType::Trap)
            .collect(),
        _ => clean
            .into_iter()
            .filter(|e| {
                matches!(
                    e.item_type,
                    StwCatalogItemType::RangedWeapon | StwCatalogItemType::MeleeWeapon
                )
            })
            .collect(),
    };
    if let Some(theater) = vault.profiles.get_mut("theater0") {
        fill_world_profile_capped(
            &mut theater.items,
            &account_id,
            "theater0",
            MAX_BACKPACK_SLOTS,
            &wanted,
            60,
            144,
            &vault.stw_perk_mode,
        );
        theater.rvn += 1;
        theater.command_revision += 1;
        theater.updated = now;
    }
    let slots_used = vault
        .profiles
        .get("theater0")
        .map(|p| p.items.len())
        .unwrap_or(0);
    Ok(json!({
        "ok": true,
        "preset": preset,
        "backpackSlots": slots_used,
        "backpackCap": MAX_BACKPACK_SLOTS
    }))
}

/// Handles STW crafting/upgrade/loadout/squad MCP mutations cleanly.
pub fn handle_stw_mcp_operation(
    vault: &mut AccountVault,
    operation: &str,
    payload: &Value,
) -> Option<Result<(), String>> {
    let now = Utc::now();
    match operation {
        "CraftWorldItem" => Some((|| {
            let schem_id = payload
                .get("targetSchematicId")
                .or_else(|| payload.get("itemId"))
                .and_then(Value::as_str)
                .unwrap_or("");
            let qty = payload
                .get("numTimesToCraft")
                .and_then(Value::as_i64)
                .unwrap_or(1)
                .clamp(1, 200);
            let schem = vault
                .profiles
                .get("campaign")
                .and_then(|p| p.items.get(schem_id))
                .cloned()
                .ok_or_else(|| format!("Schematic not found: {schem_id}"))?;
            let theater = vault
                .profiles
                .get_mut("theater0")
                .ok_or_else(|| "theater0 profile missing".to_string())?;
            if theater.items.len() >= MAX_BACKPACK_SLOTS {
                return Err("Backpack full (240/240)".to_string());
            }
            let crafted_guid =
                deterministic_stw_guid(&vault.account_id, "theater0", &format!("craft:{schem_id}"), false);
            theater.items.insert(
                crafted_guid,
                McpItem {
                    template_id: schem.template_id,
                    attributes: schem.attributes,
                    quantity: qty,
                },
            );
            theater.rvn += 1;
            theater.command_revision += 1;
            theater.updated = now;
            Ok(())
        })()),
        "UpgradeItemBulk" | "PromoteItem" | "ConvertItem" => Some((|| {
            let item_id = payload
                .get("targetItemId")
                .or_else(|| payload.get("itemId"))
                .and_then(Value::as_str)
                .unwrap_or("");
            let desired_level = payload
                .get("desiredLevel")
                .and_then(Value::as_u64)
                .unwrap_or(50)
                .clamp(1, 60);
            let camp = vault
                .profiles
                .get_mut("campaign")
                .ok_or_else(|| "campaign profile missing".to_string())?;
            if let Some(it) = camp.items.get_mut(item_id) {
                if let Some(obj) = it.attributes.as_object_mut() {
                    obj.insert("level".to_string(), json!(desired_level));
                    obj.insert(
                        "power_level".to_string(),
                        json!(if desired_level > 50 { 144 } else { 130 }),
                    );
                }
            }
            camp.rvn += 1;
            camp.command_revision += 1;
            camp.updated = now;
            Ok(())
        })()),
        "RecycleItemBatch" => Some((|| {
            let ids: Vec<String> = payload
                .get("targetItemIds")
                .and_then(Value::as_array)
                .map(|arr| {
                    arr.iter()
                        .filter_map(|v| v.as_str().map(ToString::to_string))
                        .collect()
                })
                .unwrap_or_default();
            if let Some(camp) = vault.profiles.get_mut("campaign") {
                for id in ids {
                    camp.items.remove(&id);
                }
                camp.rvn += 1;
                camp.command_revision += 1;
                camp.updated = now;
            }
            Ok(())
        })()),
        "SetHeroLoadout" | "AssignWorkerToSquad" | "PurchaseOrUpgradeHomebaseNode" => Some((|| {
            if let Some(camp) = vault.profiles.get_mut("campaign") {
                if operation == "AssignWorkerToSquad" {
                    let wid = payload.get("characterId").and_then(Value::as_str).unwrap_or("");
                    let squad = payload.get("squadId").and_then(Value::as_str).unwrap_or("");
                    let slot = payload.get("slotIndex").and_then(Value::as_u64).unwrap_or(0);
                    if let Some(it) = camp.items.get_mut(wid) {
                        if let Some(obj) = it.attributes.as_object_mut() {
                            obj.insert("squad_id".to_string(), json!(squad));
                            obj.insert("squad_slot_idx".to_string(), json!(slot));
                        }
                    }
                }
                camp.rvn += 1;
                camp.command_revision += 1;
                camp.updated = now;
            }
            Ok(())
        })()),
        _ => None,
    }
}

/// Adapts a stored profile for the requesting client build version during QueryProfile/ClientQuestLogin.
pub fn adapt_for_query(
    vault: &AccountVault,
    profile_id: McpProfileId,
    build_version: &str,
) -> Option<project_r_shared::McpProfile> {
    vault
        .profiles
        .get(profile_id.as_str())
        .map(|p| adapt_profile_for_client(p, profile_id, build_version))
}

#[cfg(test)]
mod tests {
    use super::*;
    use project_r_shared::ProgressionMode;

    #[test]
    fn max_inventory_is_idempotent_capped_and_cross_era_safe() {
        let mut vault = crate::catalog::build_default_vault(
            "stw_max_test",
            "Commander",
            ProgressionMode::UnlockAll,
            0,
            0,
        );
        let req = StwMaxInventoryRequest {
            account_id: Some("stw_max_test".to_string()),
            tier_mode: "auto_era_max".to_string(),
            perk_mode: "legacy_double_element".to_string(),
            include_founders: true,
            fill_backpack: true,
            fill_storage: true,
            build_version: Some("44.10".to_string()),
        };
        let first = apply_stw_max_inventory(&mut vault, &req).expect("first apply");
        let camp_count_1 = vault.profiles["campaign"].items.len();
        let bp_count_1 = vault.profiles["theater0"].items.len();
        let st_count_1 = vault.profiles["outpost0"].items.len();
        assert!(bp_count_1 <= MAX_BACKPACK_SLOTS);
        assert!(st_count_1 <= MAX_STORAGE_SLOTS);
        assert!(vault.stw_max_applied);
        assert_eq!(first["sandboxLocked"], json!(true));

        let _second = apply_stw_max_inventory(&mut vault, &req).expect("second idempotent apply");
        assert_eq!(vault.profiles["campaign"].items.len(), camp_count_1);
        assert_eq!(vault.profiles["theater0"].items.len(), bp_count_1);
        assert_eq!(vault.profiles["outpost0"].items.len(), st_count_1);

        // Verify cross-era matrix: Cert-CL-3532353, v4.10, v10.40, v14.60, v44.10
        for build in ["Cert-CL-3532353", "4.10", "10.40", "14.60", "44.10"] {
            let adapted =
                adapt_for_query(&vault, McpProfileId::Campaign, build).expect("adapted profile");
            let era = resolve_stw_era(build);
            for item in adapted.items.values() {
                let intro = item
                    .attributes
                    .get("introduced_cl")
                    .and_then(Value::as_u64)
                    .unwrap_or(0);
                assert!(
                    intro <= era.client_cl,
                    "Build {build} ({}) leaked item introduced at {intro}",
                    era.client_cl
                );
            }
        }
    }
}
