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
