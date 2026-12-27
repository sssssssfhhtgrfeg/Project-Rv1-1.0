use crate::mcp::{athena, common_core};
use crate::services::asset_resolver::sanitize_asset_segment;
use chrono::Utc;
use project_r_shared::{AccountVault, McpItem, StwFounderTier};
use serde_json::{json, Value};

pub fn sync_br_loadout_over_commander(
    vault: &mut AccountVault,
    slot_name_raw: &str,
    item_to_slot: &str,
    slot_idx: usize,
) -> Result<(), String> {
    let slot_name = athena::normalize_slot_name(slot_name_raw);
    let camp = vault
        .profiles
        .get_mut("campaign")
        .ok_or_else(|| "campaign profile missing".to_string())?;

    let loadout_key = "CampaignHeroLoadout:campaign_loadout_primary".to_string();
    let entry = camp.items.entry(loadout_key.clone()).or_insert_with(|| McpItem {
        template_id: loadout_key,
        attributes: json!({
            "loadout_name": "Project R STW Commander",
            "commander_hero": "Hero:HID_Commando_Mythic_MasterGrenadier",
            "cosmetic_loadout": {
                "character": "",
                "backpack": "",
                "pickaxe": "",
                "wraps": ["", "", "", "", "", "", ""],
                "dances": ["", "", "", "", "", ""]
            }
        }),
        quantity: 1,
    });

    if let Some(cl) = entry
        .attributes
        .get_mut("cosmetic_loadout")
        .and_then(|v| v.as_object_mut())
    {
        match slot_name {
            "Character" => {
                cl.insert("character".to_string(), json!(item_to_slot));
            }
            "Backpack" => {
                cl.insert("backpack".to_string(), json!(item_to_slot));
            }
            "Pickaxe" => {
                cl.insert("pickaxe".to_string(), json!(item_to_slot));
            }
            "ItemWrap" => {
                let wraps = cl
                    .entry("wraps")
                    .or_insert_with(|| json!(vec![""; 7]));
                if let Some(arr) = wraps.as_array_mut() {
                    while arr.len() < 7 {
                        arr.push(json!(""));
                    }
                    arr[slot_idx.min(6)] = json!(item_to_slot);
                }
            }
            "Dance" => {
                let dances = cl
                    .entry("dances")
                    .or_insert_with(|| json!(vec![""; 6]));
                if let Some(arr) = dances.as_array_mut() {
                    while arr.len() < 6 {
                        arr.push(json!(""));
                    }
                    arr[slot_idx.min(5)] = json!(item_to_slot);
                }
            }
            _ => {}
        }
    }
    camp.rvn += 1;
    camp.command_revision += 1;
    camp.updated = Utc::now();
    Ok(())
}

pub fn stw_profile_snapshot(vault: &AccountVault) -> Value {
    let camp = vault.profiles.get("campaign");
    let stats_attrs = camp.and_then(|p| p.stats.get("attributes"));
    let research = stats_attrs.and_then(|a| a.get("research_levels"));

    let fort = json!({
        "fortitude": research.and_then(|r| r.get("fortitude")).and_then(|v| v.as_u64()).unwrap_or(120),
        "offense": research.and_then(|r| r.get("offense")).and_then(|v| v.as_u64()).unwrap_or(120),
        "resistance": research.and_then(|r| r.get("resistance")).and_then(|v| v.as_u64()).unwrap_or(120),
        "tech": research.and_then(|r| r.get("tech")).and_then(|v| v.as_u64()).unwrap_or(120),
    });

    let founder_tier = camp
        .and_then(|c| c.items.get("Token:campaignaccess"))
        .and_then(|t| t.attributes.get("edition"))
        .and_then(|v| v.as_str())
        .unwrap_or("Ultimate");

    let ventures_level = stats_attrs
        .and_then(|a| a.get("ventures_level"))
        .and_then(|v| v.as_u64())
        .unwrap_or(50);

    let commander_hero = camp
        .and_then(|c| c.items.get("CampaignHeroLoadout:campaign_loadout_primary"))
        .and_then(|l| l.attributes.get("commander_hero"))
        .and_then(|v| v.as_str())
        .map(ToString::to_string)
        .or_else(|| {
            camp.and_then(|c| {
                c.items
                    .keys()
                    .find(|k| k.starts_with("Hero:") || k.contains("HID_"))
                    .cloned()
            })
        })
        .unwrap_or_else(|| "Hero:HID_Commando_013_Mythic_T05".to_string());

    let commander_bare = commander_hero
        .split(':')
        .last()
        .unwrap_or(&commander_hero)
        .to_string();

    json!({
        "accountId": vault.account_id,
        "displayName": vault.display_name,
        "powerLevel": vault.stw_power_level,
        "twinePeaksUnlocked": vault.stw_twine_peaks_unlocked,
        "fortStats": fort,
        "commanderHeroTemplate": commander_hero,
        "commanderHeroBareId": commander_bare,
        "founderTier": founder_tier,
        "venturesLevel": ventures_level,
        "vbucks": vault.vbucks,
        "xrayTickets": common_core::get_xray_tickets(vault),
        "schematicCount": camp.map(|c| c.items.keys().filter(|k| k.starts_with("Schematic:") || k.starts_with("Weapon:")).count()).unwrap_or(0),
        "survivorCount": camp.map(|c| c.items.keys().filter(|k| k.starts_with("Worker:") || k.contains("SID_")).count()).unwrap_or(0),
    })
}

pub fn grant_stw_item(
    vault: &mut AccountVault,
    template_raw: &str,
    level: u32,
    godroll: bool,
) -> Result<Value, String> {
    let trimmed = template_raw.trim();
    if trimmed.is_empty() || trimmed.len() > 160 {
        return Err("Invalid STW template ID".to_string());
    }
    let bare = trimmed.split(':').last().unwrap_or(trimmed);
    let safe_bare = sanitize_asset_segment(bare)?;

    let normalized_tid = if trimmed.contains(':') {
        trimmed.to_string()
    } else if safe_bare.starts_with("HID_") {
        format!("Hero:{safe_bare}")
    } else if safe_bare.starts_with("SID_Worker") || safe_bare.starts_with("Manager_") {
        format!("Worker:{safe_bare}")
    } else if safe_bare.starts_with("WID_") {
        format!("Weapon:{safe_bare}")
    } else {
        format!("Schematic:{safe_bare}")
    };

    let clamped_level = level.clamp(1, 60);
    let pl = match clamped_level {
        1..=10 => 34,
        11..=20 => 58,
        21..=30 => 82,
        31..=40 => 106,
        41..=50 => 130,
        _ => 144,
    };

    let alterations = if godroll {
        vec![
            "Aid_Att_CriticalChance_T05",
            "Aid_Att_CriticalDamage_T05",
            "Aid_Att_Element_Energy_T05",
            "Aid_Att_Damage_T05",
            "Aid_Att_ReloadSpeed_T05",
            "Aid_Att_Conditional_Affliction_T05",
        ]
    } else {
        vec!["Aid_Att_Damage_T03", "Aid_Att_Element_Physical_T03"]
    };

    let camp = vault
        .profiles
        .get_mut("campaign")
        .ok_or_else(|| "campaign profile missing".to_string())?;
    camp.items.insert(
        normalized_tid.clone(),
        McpItem {
            template_id: normalized_tid.clone(),
            attributes: json!({
                "level": clamped_level,
                "power_level": pl,
                "godroll": godroll,
                "alterations": alterations,
                "perk_rarity": if godroll { "legendary" } else { "epic" },
                "item_seen": true,
                "granted_by": "ProjectR-STW-Admin"
            }),
            quantity: 1,
        },
    );
    camp.rvn += 1;
    camp.command_revision += 1;
    camp.updated = Utc::now();

    Ok(json!({
        "templateId": normalized_tid,
        "bareId": safe_bare,
        "level": clamped_level,
        "powerLevel": pl,
        "godroll": godroll
    }))
}

pub fn apply_founder_tier(vault: &mut AccountVault, tier: StwFounderTier) -> Result<Value, String> {
    let mut granted_schematics = Vec::new();
    {
        let camp = vault
            .profiles
            .get_mut("campaign")
            .ok_or_else(|| "campaign profile missing".to_string())?;

        camp.items.insert(
            "Token:campaignaccess".to_string(),
            McpItem {
                template_id: "Token:campaignaccess".to_string(),
                attributes: json!({
                    "founder": true,
                    "edition": tier.as_str(),
                    "label": tier.label()
                }),
                quantity: 1,
            },
        );

        let mut schematics = vec![("Schematic:SID_Defender_Founder_Pistol", "Founder Defender")];
        if matches!(
            tier,
            StwFounderTier::Deluxe
                | StwFounderTier::SuperDeluxe
                | StwFounderTier::Limited
                | StwFounderTier::Ultimate
        ) {
            schematics.push((
                "Schematic:SID_Pistol_FoundersRevolt_R_Ore_T05",
                "Founder's Revolt",
            ));
        }
        if matches!(
            tier,
            StwFounderTier::Limited | StwFounderTier::Ultimate
        ) {
            schematics.push((
                "Schematic:SID_Sword_FoundersBlazingMasamune_R_Ore_T05",
                "Founder's Blazing Masamune",
            ));
            schematics.push((
                "Schematic:SID_Shotgun_FoundersDeconstructor_R_Ore_T05",
                "Founder's Deconstructor",
            ));
            schematics.push((
                "Schematic:SID_Assault_FoundersDrumroll_R_Ore_T05",
                "Founder's Drumroll",
            ));
        }
        if tier == StwFounderTier::Ultimate {
            schematics.push((
                "Schematic:SID_Assault_Nocturno_R_Ore_T05",
                "Nocturno",
            ));
        }

        for (tid, label) in schematics {
            camp.items.insert(
                tid.to_string(),
                McpItem {
                    template_id: tid.to_string(),
                    attributes: json!({
                        "level": 50,
                        "power_level": 130,
                        "godroll": true,
                        "display_name": label,
                        "founder_pack": tier.as_str(),
                        "item_seen": true
                    }),
                    quantity: 1,
                },
            );
            granted_schematics.push(label);
        }
        camp.rvn += 1;
        camp.command_revision += 1;
        camp.updated = Utc::now();
    }

    common_core::grant_founder_entitlement(vault, tier);
    let athena_cosmetics = athena::grant_founder_cosmetics(vault);
    let athena_banners = athena::unlock_stw_banners(vault);

    Ok(json!({
        "tier": tier.as_str(),
        "label": tier.label(),
        "grantedSchematics": granted_schematics,
        "athenaFounderCosmeticsGranted": athena_cosmetics,
        "athenaBannersGranted": athena_banners
    }))
}

pub fn autosquad_survivors(vault: &mut AccountVault) -> Result<Value, String> {
    let squads = [
        ("TrainingTeam", "Manager_Fortitude_Joel", "Pragmatic"),
        ("EMTSquad", "Manager_Fortitude_Karolina", "Dreamer"),
        ("FireTeamAlpha", "Manager_Offense_Mythic_01", "Adventurous"),
        ("CloseAssaultSquad", "Manager_Offense_Mythic_02", "Competitive"),
        ("ScoutingParty", "Manager_Resistance_Mythic_01", "Analytical"),
        ("Gadgeteers", "Manager_Resistance_Mythic_02", "Cooperative"),
        ("CorpsOfEngineering", "Manager_Tech_Mythic_01", "Curious"),
        ("ThinkTank", "Manager_Tech_Mythic_02", "Dependable"),
    ];

    let camp = vault
        .profiles
        .get_mut("campaign")
        .ok_or_else(|| "campaign profile missing".to_string())?;

    let mut slotted = 0usize;
    for (squad_id, lead_id, personality) in squads {
        let lead_tid = format!("Worker:{lead_id}");
        camp.items.insert(
            lead_tid.clone(),
            McpItem {
                template_id: lead_tid,
                attributes: json!({
                    "level": 50,
                    "tier": 5,
                    "rarity": "mythic",
                    "personality": personality,
                    "squad_id": squad_id,
                    "squad_slot_idx": 0,
                    "slotted_by": "STW-AutoSquad",
                    "item_seen": true
                }),
                quantity: 1,
            },
        );
        slotted += 1;

        for idx in 1..=7usize {
            let member_tid = format!("Worker:SID_Worker_Mythic_{squad_id}_{idx}");
            camp.items.insert(
                member_tid.clone(),
                McpItem {
                    template_id: member_tid,
                    attributes: json!({
                        "level": 50,
                        "tier": 5,
                        "rarity": "legendary",
                        "personality": personality,
                        "squad_id": squad_id,
                        "squad_slot_idx": idx,
                        "slotted_by": "STW-AutoSquad",
                        "item_seen": true
                    }),
                    quantity: 1,
                },
            );
            slotted += 1;
        }
    }

    vault.stw_power_level = 145;
    vault.stw_twine_peaks_unlocked = true;

    if let Some(attrs) = camp.stats.get_mut("attributes").and_then(|v| v.as_object_mut()) {
        attrs.insert("power_level".to_string(), json!(145));
        attrs.insert("twine_peaks_unlocked".to_string(), json!(true));
        attrs.insert(
            "research_levels".to_string(),
            json!({
                "fortitude": 120,
                "offense": 120,
                "resistance": 120,
                "tech": 120
            }),
        );
    }
    camp.rvn += 1;
    camp.command_revision += 1;
    camp.updated = Utc::now();

    Ok(json!({
        "slottedSurvivors": slotted,
        "newPowerLevel": vault.stw_power_level,
        "squadCount": squads.len()
    }))
}

pub fn claim_daily_stw_rewards(vault: &mut AccountVault, claim_type: &str) -> Value {
    let mut vbucks_awarded = 0i64;
    let mut xray_awarded = 0i64;
    let mut claimed_quests = Vec::new();

    for quest in &mut vault.quests {
        if !quest.completed
            && (claim_type == "all"
                || quest
                    .quest_id
                    .to_ascii_lowercase()
                    .contains(&claim_type.to_ascii_lowercase()))
        {
            quest.current = quest.target;
            quest.completed = true;
            vbucks_awarded += quest.vbucks_reward;
            xray_awarded += quest.vbucks_reward;
            claimed_quests.push(quest.quest_id.clone());
        }
    }

    if claimed_quests.is_empty() && (claim_type == "daily" || claim_type == "all") {
        // Founder Daily Login / Alert bonus
        vbucks_awarded += 80;
        xray_awarded += 80;
    }

    common_core::add_vbucks_and_xray(vault, vbucks_awarded, xray_awarded);
    if let Some(camp) = vault.profiles.get_mut("campaign") {
        camp.rvn += 1;
        camp.command_revision += 1;
        camp.updated = Utc::now();
    }

    json!({
        "ok": true,
        "claimType": claim_type,
        "claimedQuests": claimed_quests,
        "vbucksAwarded": vbucks_awarded,
        "xrayTicketsAwarded": xray_awarded,
        "newVbucksBalance": vault.vbucks,
        "newXrayBalance": common_core::get_xray_tickets(vault)
    })
}

pub fn spawn_theater0_backpack_item(
    vault: &mut AccountVault,
    template_id: &str,
    quantity: i64,
    power_level: u32,
    element: &str,
    godroll: bool,
) -> Result<Value, String> {
    let clean = template_id.trim();
    if clean.is_empty() || clean.len() > 160 {
        return Err("Invalid backpack template ID".to_string());
    }
    let theater = vault
        .profiles
        .get_mut("theater0")
        .ok_or_else(|| "theater0 profile missing".to_string())?;
    let key = format!("{clean}:pl{power_level}:{element}");
    theater.items.insert(
        key.clone(),
        McpItem {
            template_id: clean.to_string(),
            attributes: json!({
                "power_level": power_level.clamp(1, 160),
                "element": element,
                "godroll": godroll,
                "durability": 1.0,
                "item_seen": true
            }),
            quantity: quantity.clamp(1, 5000),
        },
    );
    theater.rvn += 1;
    theater.command_revision += 1;
    theater.updated = Utc::now();

    Ok(json!({
        "itemKey": key,
        "templateId": clean,
        "quantity": quantity.clamp(1, 5000),
        "powerLevel": power_level.clamp(1, 160),
        "element": element,
        "godroll": godroll
    }))
}

pub fn grant_stw_exclusive_bundle(
    vault: &mut AccountVault,
    bundle_key: &str,
    is_online_progression: bool,
    custom_perks: Option<&[String]>,
    custom_power_level: Option<u32>,
) -> Result<Value, String> {
    use crate::stw_catalog_filter::{
        evolution_path_json, is_unreleased_or_dev_stw_item, items_for_bundle,
        validate_schematic_perks, StwBundleId, StwExclusiveCategory,
    };

    let bundle = StwBundleId::parse(bundle_key)
        .ok_or_else(|| format!("Unknown STW exclusive bundle key: {bundle_key}"))?;
    let items = items_for_bundle(bundle);
    if items.is_empty() {
        return Err(format!("No verified retail items available for bundle {}", bundle.as_str()));
    }

    if let Some(perks) = custom_perks {
        let pl = custom_power_level.unwrap_or(130);
        validate_schematic_perks(perks, pl, is_online_progression).map_err(|e| e.message)?;
    }

    let now = Utc::now();
    let evo_paths = evolution_path_json();
    let mut granted_campaign = Vec::new();
    let mut granted_athena = Vec::new();
    let mut granted_common_core = Vec::new();
    let mut skipped_duplicates = Vec::new();

    for item in items {
        if is_unreleased_or_dev_stw_item(
            item.template_id,
            item.name,
            item.tags,
            item.has_retail_release,
        ) {
            continue;
        }

        let target = item.target_profile;
        let profile = vault
            .profiles
            .get_mut(target)
            .ok_or_else(|| format!("{target} profile missing"))?;

        let key = item.template_id.to_string();
        let already_owned = profile.items.contains_key(&key)
            || profile
                .items
                .values()
                .any(|existing| existing.template_id.eq_ignore_ascii_case(&key));

        if already_owned {
            skipped_duplicates.push(key);
            continue;
        }

        if target == "campaign" {
            if item.is_schematic {
                let effective_perks: Vec<String> = custom_perks
                    .map(|p| p.to_vec())
                    .unwrap_or_else(|| item.default_perks.iter().map(|s| s.to_string()).collect());
                validate_schematic_perks(
                    &effective_perks,
                    custom_power_level.unwrap_or(34),
                    is_online_progression,
                )
                .map_err(|e| e.message)?;

                profile.items.insert(
                    key.clone(),
                    McpItem {
                        template_id: key.clone(),
                        attributes: json!({
                            "level": 1,
                            "tier": 1,
                            "max_tier": 5,
                            "power_level": 34,
                            "max_power_level": 144,
                            "craft_material": "Copper",
                            "evolution_paths": evo_paths,
                            "alterations": effective_perks,
                            "perk_rarity": "legendary",
                            "rarity": item.rarity,
                            "display_name": item.name,
                            "weapon_id": item.weapon_id,
                            "vfx_profile": item.vfx_profile,
                            "edition_source": item.edition_or_source,
                            "bundle": bundle.as_str(),
                            "item_seen": true,
                            "legacy_sandbox_enabled": !is_online_progression,
                            "granted_by": "ProjectR-GrantStwExclusiveBundle"
                        }),
                        quantity: 1,
                    },
                );
            } else {
                profile.items.insert(
                    key.clone(),
                    McpItem {
                        template_id: key.clone(),
                        attributes: json!({
                            "level": 1,
                            "tier": 1,
                            "max_tier": 5,
                            "power_level": 34,
                            "max_power_level": 144,
                            "rarity": item.rarity,
                            "display_name": item.name,
                            "vfx_profile": item.vfx_profile,
                            "edition_source": item.edition_or_source,
                            "bundle": bundle.as_str(),
                            "item_seen": true,
                            "granted_by": "ProjectR-GrantStwExclusiveBundle"
                        }),
                        quantity: 1,
                    },
                );
            }
            granted_campaign.push(key);
        } else if target == "athena" {
            profile.items.insert(
                key.clone(),
                McpItem {
                    template_id: key.clone(),
                    attributes: json!({
                        "item_seen": true,
                        "favorite": false,
                        "variants": [],
                        "display_name": item.name,
                        "edition_source": item.edition_or_source,
                        "bundle": bundle.as_str()
                    }),
                    quantity: 1,
                },
            );
            granted_athena.push(key);
        } else {
            profile.items.insert(
                key.clone(),
                McpItem {
                    template_id: key.clone(),
                    attributes: json!({
                        "item_seen": true,
                        "display_name": item.name,
                        "edition_source": item.edition_or_source,
                        "bundle": bundle.as_str()
                    }),
                    quantity: 1,
                },
            );
            granted_common_core.push(key);
        }

        profile.rvn += 1;
        profile.command_revision += 1;
        profile.updated = now;
    }

    if matches!(
        bundle,
        StwBundleId::FoundersUltimate | StwBundleId::FoundersLimited
    ) {
        let tier = if bundle == StwBundleId::FoundersUltimate {
            StwFounderTier::Ultimate
        } else {
            StwFounderTier::Limited
        };
        if let Some(camp) = vault.profiles.get_mut("campaign") {
            camp.items.insert(
                "Token:campaignaccess".to_string(),
                McpItem {
                    template_id: "Token:campaignaccess".to_string(),
                    attributes: json!({
                        "founder": true,
                        "edition": tier.as_str(),
                        "label": tier.label()
                    }),
                    quantity: 1,
                },
            );
            camp.rvn += 1;
            camp.command_revision += 1;
            camp.updated = now;
        }
        common_core::grant_founder_entitlement(vault, tier);
        // Ensure campaign starter category metadata mirrors banner ownership
        let _ = athena::unlock_stw_banners(vault);
    }

    let _ = StwExclusiveCategory::Founders;
    Ok(json!({
        "ok": true,
        "bundle": bundle.as_str(),
        "isOnlineProgression": is_online_progression,
        "grantedCampaign": granted_campaign,
        "grantedAthena": granted_athena,
        "grantedCommonCore": granted_common_core,
        "skippedDuplicates": skipped_duplicates,
        "evolutionPaths": evo_paths
    }))
}

pub fn max_stw_sandbox_vault(
    vault: &mut AccountVault,
    include_modded_sandbox: bool,
    is_online_progression: bool,
) -> Result<Value, String> {
    if include_modded_sandbox && is_online_progression {
        return Err(
            "MODDED_ISOLATED: Modded PL 144 / double-element presets are restricted to Offline / Sandbox profiles and blocked in Online Progression."
                .to_string(),
        );
    }

    let squad_summary = autosquad_survivors(vault)?;
    let all_bundles = [
        "founders_ultimate",
        "founders_limited",
        "platform_ps_xbox",
        "starter_packs_all",
        "battle_breakers",
        "birthday_heroes",
        "storm_king_mythics",
    ];
    for bundle in all_bundles {
        let _ = grant_stw_exclusive_bundle(vault, bundle, is_online_progression, None, Some(144))?;
    }

    let godroll_perks = json!([
        "Aid_Att_CriticalChance_T05",
        "Aid_Att_CriticalDamage_T05",
        "Aid_Att_Element_Energy_T05",
        "Aid_Att_Damage_T05",
        "Aid_Att_ReloadSpeed_T05",
        "Aid_Att_Conditional_Affliction_T05"
    ]);
    let now = Utc::now();

    if let Some(camp) = vault.profiles.get_mut("campaign") {
        for (tid, item) in camp.items.iter_mut() {
            if tid.starts_with("Schematic:") || tid.starts_with("Hero:") || tid.starts_with("Worker:") {
                if let Some(attrs) = item.attributes.as_object_mut() {
                    attrs.insert("level".to_string(), json!(60));
                    attrs.insert("power_level".to_string(), json!(144));
                    attrs.insert("max_level_cap".to_string(), json!(60));
                    attrs.insert("supercharged".to_string(), json!(true));
                    if tid.starts_with("Schematic:") {
                        attrs.insert("alterations".to_string(), godroll_perks.clone());
                        attrs.insert("godroll".to_string(), json!(true));
                    }
                }
            }
        }
        if let Some(attrs) = camp.stats.get_mut("attributes").and_then(|v| v.as_object_mut()) {
            attrs.insert("ventures_level".to_string(), json!(50));
            attrs.insert("commander_level".to_string(), json!(310));
        }

        if include_modded_sandbox && !is_online_progression {
            let modded_presets = [
                ("Schematic:Modded_Nocturno_DoubleElement_T05", "Nocturno [Modded Legacy Double-Element 144]", vec!["Aid_Att_Element_Fire_T05", "Aid_Att_Element_Energy_T05", "Aid_Att_CriticalDamage_T05", "Aid_Att_CriticalDamage_T05", "Aid_Att_FireRate_T05", "Aid_Att_Conditional_Affliction_T05"]),
                ("Schematic:Modded_GraveDigger_Legacy144", "Grave Digger [Modded Legacy Double-Element 144]", vec!["Aid_Att_Element_Fire_T05", "Aid_Att_Element_Water_T05", "Aid_Att_Damage_T05", "Aid_Att_CriticalChance_T05", "Aid_Att_CriticalDamage_T05", "Aid_Att_ReloadSpeed_T05"]),
                ("Schematic:Modded_JackOLauncher_DoubleElement144", "Jack-O-Launcher [Modded Legacy 144]", vec!["Aid_Att_Element_Fire_T05", "Aid_Att_Element_Nature_T05", "Aid_Att_ReloadSpeed_T05", "Aid_Att_Damage_T05", "Aid_Att_Durability_T05", "Aid_Att_Conditional_Affliction_T05"]),
                ("Schematic:Modded_StormKing_Scourge_144", "Storm King's Scourge [Sandbox Max 144]", vec!["Aid_Att_Element_Energy_T05", "Aid_Att_CriticalDamage_T05", "Aid_Att_CriticalDamage_T05", "Aid_Att_FireRate_T05", "Aid_Att_Damage_T05", "Aid_Att_HeatCapacity_T05"]),
                ("Schematic:Modded_StormKing_Wrath_144", "Storm King's Wrath [Sandbox Max 144]", vec!["Aid_Att_Element_Physical_T05", "Aid_Att_CriticalChance_T05", "Aid_Att_CriticalDamage_T05", "Aid_Att_CriticalDamage_T05", "Aid_Att_Damage_T05", "Aid_Att_FireRate_T05"]),
            ];
            for (tid, label, perks) in modded_presets {
                camp.items.insert(
                    tid.to_string(),
                    McpItem {
                        template_id: tid.to_string(),
                        attributes: json!({
                            "display_name": label,
                            "level": 60,
                            "power_level": 144,
                            "alterations": perks,
                            "godroll": true,
                            "sandbox_modded": true,
                            "online_progression_blocked": true,
                            "item_seen": true
                        }),
                        quantity: 1,
                    },
                );
            }
        }
        camp.rvn += 1;
        camp.command_revision += 1;
        camp.updated = now;
    }

    if let Some(theater) = vault.profiles.get_mut("theater0") {
        let mats = [
            ("Ingredient:Ingredient_Crystal_Sunbeam", 9999i64),
            ("Ingredient:Ingredient_Ore_Brightcore", 9999i64),
            ("Ingredient:Ingredient_Mechanical_Parts_T05", 9999i64),
            ("Ingredient:Ingredient_Mineral_Powder_T05", 9999i64),
            ("Ingredient:Ingredient_Twine_T05", 9999i64),
            ("Ingredient:Ingredient_Active_Powercell", 9999i64),
        ];
        for (tid, qty) in mats {
            theater.items.insert(
                tid.to_string(),
                McpItem {
                    template_id: tid.to_string(),
                    attributes: json!({ "item_seen": true, "stack_max": true }),
                    quantity: qty,
                },
            );
        }
        theater.rvn += 1;
        theater.command_revision += 1;
        theater.updated = now;
    }

    Ok(json!({
        "ok": true,
        "powerLevel": vault.stw_power_level,
        "twinePeaksUnlocked": vault.stw_twine_peaks_unlocked,
        "mythicsCount": 5,
        "squadCount": squad_summary["squadCount"],
        "slottedSurvivors": squad_summary["slottedSurvivors"],
        "includeModdedSandbox": include_modded_sandbox && !is_online_progression,
        "isOnlineProgression": is_online_progression
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashSet;

    #[test]
    fn grant_founders_ultimate_grants_all_pairs_and_br_cosmetics_without_dupes() {
        let mut vault = crate::catalog::build_default_vault(
            "test_founder_acct",
            "TestFounder",
            project_r_shared::ProgressionMode::UnlockAll,
            0,
            0,
        );
        let first = grant_stw_exclusive_bundle(&mut vault, "founders_ultimate", true, None, None)
            .expect("founders_ultimate should succeed");

        let camp = vault.profiles.get("campaign").unwrap();
        let athena = vault.profiles.get("athena").unwrap();
        let cc = vault.profiles.get("common_core").unwrap();

        // Nocturno & 4 Limited Class Weapons
        assert!(camp
            .items
            .contains_key("Schematic:SID_Assault_Auto_Founders_SR_Ore_T05"));
        assert!(camp
            .items
            .contains_key("Schematic:SID_Assault_FoundersDrumroll_R_Ore_T05"));
        assert!(camp
            .items
            .contains_key("Schematic:SID_Shotgun_FoundersDeconstructor_R_Ore_T05"));
        assert!(camp
            .items
            .contains_key("Schematic:SID_Pistol_FoundersQuickshot_R_Ore_T05"));
        assert!(camp
            .items
            .contains_key("Schematic:SID_Sword_FoundersBlazingMasamune_R_Ore_T05"));

        // Verify Copper Tier 1 grant with T5 evolution path up to PL 144
        let nocturno = &camp.items["Schematic:SID_Assault_Auto_Founders_SR_Ore_T05"];
        assert_eq!(nocturno.attributes["tier"], json!(1));
        assert_eq!(nocturno.attributes["craft_material"], json!("Copper"));
        assert_eq!(nocturno.attributes["max_power_level"], json!(144));

        // 4 Limited Hero pairs (8 heroes)
        assert!(camp.items.contains_key("Hero:HID_Commando_011_Founders_F_SR_T05"));
        assert!(camp.items.contains_key("Hero:HID_Commando_012_Founders_M_SR_T05"));
        assert!(camp.items.contains_key("Hero:HID_Constructor_011_Founders_F_SR_T05"));
        assert!(camp.items.contains_key("Hero:HID_Constructor_012_Founders_M_SR_T05"));
        assert!(camp.items.contains_key("Hero:HID_Ninja_011_Founders_F_SR_T05"));
        assert!(camp.items.contains_key("Hero:HID_Ninja_012_Founders_M_SR_T05"));
        assert!(camp.items.contains_key("Hero:HID_Outlander_011_Founders_F_SR_T05"));
        assert!(camp.items.contains_key("Hero:HID_Outlander_012_Founders_M_SR_T05"));

        // Cross-mode BR cosmetics + banners
        assert!(athena
            .items
            .contains_key("AthenaCharacter:CID_096_Athena_Commando_F_Founder"));
        assert!(athena
            .items
            .contains_key("AthenaCharacter:CID_095_Athena_Commando_M_Founder"));
        assert!(athena.items.contains_key("AthenaGlider:Umbrella_Founders"));
        assert!(athena.items.contains_key("AthenaGlider:FounderGlider"));
        assert!(athena.items.contains_key("AthenaDance:EID_RideThePony_Athena"));
        assert!(athena.items.contains_key("AthenaDance:EID_RideThePonyTwo"));
        assert!(cc
            .items
            .contains_key("HomebaseBannerIcon:FoundersBannerUltimate"));

        let camp_keys: HashSet<String> = camp.items.keys().cloned().collect();
        assert_eq!(camp_keys.len(), camp.items.len());

        // Re-granting produces zero duplicate inserts
        let first_camp_count = first["grantedCampaign"].as_array().unwrap().len();
        assert!(first_camp_count >= 25);
        let second = grant_stw_exclusive_bundle(&mut vault, "founders_ultimate", true, None, None)
            .expect("second idempotent call should succeed");
        assert_eq!(second["grantedCampaign"].as_array().unwrap().len(), 0);
        assert_eq!(second["grantedAthena"].as_array().unwrap().len(), 0);
    }

    #[test]
    fn online_progression_rejects_legacy_double_element_in_bundle_grant() {
        let mut vault = crate::catalog::build_default_vault(
            "test_online_acct",
            "TestOnline",
            project_r_shared::ProgressionMode::Progression,
            0,
            0,
        );
        let legacy = vec![
            "Aid_Att_Element_Fire_T05".to_string(),
            "Aid_Att_Element_Energy_T05".to_string(),
        ];
        assert!(grant_stw_exclusive_bundle(
            &mut vault,
            "founders_ultimate",
            true,
            Some(&legacy),
            Some(130)
        )
        .is_err());

        assert!(grant_stw_exclusive_bundle(
            &mut vault,
            "founders_ultimate",
            false,
            Some(&legacy),
            Some(130)
        )
        .is_ok());
    }
}

