use crate::services::asset_resolver::{is_blocked_cosmetic_name_or_id, sanitize_asset_segment};
use crate::shop_ai::items_contain_template;
use chrono::Utc;
use project_r_shared::{
    AccountVault, AssetManifestEntry, CosmeticPreset, LockerV4SlotEntry, McpItem, ProgressionMode,
    VariantSelection,
};
use serde_json::{json, Value};

pub const ALL_ATHENA_SLOTS: &[&str] = &[
    "Character",
    "Backpack",
    "Pickaxe",
    "Glider",
    "SkyDiveContrail",
    "Dance",
    "ItemWrap",
    "LoadingScreen",
    "MusicPack",
    "Shoes",
    "CarBody",
    "CarSkin",
    "CarWheel",
    "CarTrail",
    "CarBoost",
    "Guitar",
    "Bass",
    "Drums",
    "Keyboard",
    "Microphone",
    "JamTrack",
];

pub fn normalize_slot_name(raw: &str) -> &'static str {
    match raw.trim().to_ascii_lowercase().as_str() {
        "character" | "outfit" | "skin" | "athenacharacter" => "Character",
        "backpack" | "backbling" | "back_bling" | "athenabackpack" => "Backpack",
        "pickaxe" | "harvesting_tool" | "athenapickaxe" => "Pickaxe",
        "glider" | "athenaglider" => "Glider",
        "skydivecontrail" | "contrail" | "athenaskydivecontrail" => "SkyDiveContrail",
        "dance" | "emote" | "emotes" | "athenadance" => "Dance",
        "itemwrap" | "itemwraps" | "wrap" | "wraps" | "athenaitemwrap" => "ItemWrap",
        "loadingscreen" | "loading_screen" | "athenaloadingscreen" => "LoadingScreen",
        "musicpack" | "music" | "lobby_music" | "athenamusicpack" => "MusicPack",
        "shoes" | "kicks" | "cosmeticshoes" => "Shoes",
        "carbody" | "vehiclebody" | "car_body" | "vehiclecosmetics_body" => "CarBody",
        "carskin" | "decal" | "car_skin" | "vehiclecosmetics_skin" => "CarSkin",
        "carwheel" | "wheel" | "wheels" | "vehiclecosmetics_wheel" => "CarWheel",
        "cartrail" | "drifttrail" | "trail" | "vehiclecosmetics_driftsmoke" => "CarTrail",
        "carboost" | "boost" | "vehiclecosmetics_booster" => "CarBoost",
        "guitar" | "sparksguitar" => "Guitar",
        "bass" | "sparksbass" => "Bass",
        "drums" | "sparksdrums" => "Drums",
        "keyboard" | "keytar" | "sparkskeyboard" => "Keyboard",
        "microphone" | "mic" | "sparksmic" => "Microphone",
        "jamtrack" | "jamtracks" | "jam_track" | "sparkssong" => "JamTrack",
        _ => "Character",
    }
}

pub fn slot_capacity(slot_name: &str) -> usize {
    match slot_name {
        "Dance" => 6,
        "ItemWrap" => 7,
        "JamTrack" => 8,
        _ => 1,
    }
}

pub fn default_prefix_for_slot(slot_name: &str) -> &'static str {
    match slot_name {
        "Character" => "AthenaCharacter",
        "Backpack" => "AthenaBackpack",
        "Pickaxe" => "AthenaPickaxe",
        "Glider" => "AthenaGlider",
        "SkyDiveContrail" => "AthenaSkyDiveContrail",
        "Dance" => "AthenaDance",
        "ItemWrap" => "AthenaItemWrap",
        "LoadingScreen" => "AthenaLoadingScreen",
        "MusicPack" => "AthenaMusicPack",
        "Shoes" => "CosmeticShoes",
        "CarBody" => "VehicleCosmetics_Body",
        "CarSkin" => "VehicleCosmetics_Skin",
        "CarWheel" => "VehicleCosmetics_Wheel",
        "CarTrail" => "VehicleCosmetics_DriftSmoke",
        "CarBoost" => "VehicleCosmetics_Booster",
        "Guitar" => "SparksGuitar",
        "Bass" => "SparksBass",
        "Drums" => "SparksDrums",
        "Keyboard" => "SparksKeyboard",
        "Microphone" => "SparksMic",
        "JamTrack" => "SparksSong",
        _ => "AthenaCharacter",
    }
}

pub fn favorite_attribute_key(slot_name: &str) -> &'static str {
    match slot_name {
        "Character" => "favorite_character",
        "Backpack" => "favorite_backpack",
        "Pickaxe" => "favorite_pickaxe",
        "Glider" => "favorite_glider",
        "SkyDiveContrail" => "favorite_skydivecontrail",
        "Dance" => "favorite_dance",
        "ItemWrap" => "favorite_itemwraps",
        "LoadingScreen" => "favorite_loadingscreen",
        "MusicPack" => "favorite_musicpack",
        "Shoes" => "favorite_shoes",
        "CarBody" => "favorite_carbody",
        "CarSkin" => "favorite_carskin",
        "CarWheel" => "favorite_carwheel",
        "CarTrail" => "favorite_cartrail",
        "CarBoost" => "favorite_carboost",
        "Guitar" => "favorite_guitar",
        "Bass" => "favorite_bass",
        "Drums" => "favorite_drums",
        "Keyboard" => "favorite_keyboard",
        "Microphone" => "favorite_microphone",
        "JamTrack" => "favorite_jamtracks",
        _ => "favorite_character",
    }
}

pub fn apply_br_customization_slot(
    attrs: &mut serde_json::Map<String, Value>,
    slot_name_raw: &str,
    item_to_slot: &str,
    index: usize,
) {
    let slot_name = normalize_slot_name(slot_name_raw);
    let cap = slot_capacity(slot_name);
    let fav_key = favorite_attribute_key(slot_name);

    if cap > 1 {
        let clamped_idx = index.min(cap - 1);
        let arr = attrs
            .entry(fav_key.to_string())
            .or_insert_with(|| json!(vec![""; cap]));
        if let Some(list) = arr.as_array_mut() {
            while list.len() < cap {
                list.push(json!(""));
            }
            list[clamped_idx] = json!(item_to_slot);
        }
    } else {
        attrs.insert(fav_key.to_string(), json!(item_to_slot));
    }
}

pub fn apply_slot_to_vault(
    vault: &mut AccountVault,
    locker_id: &str,
    slot_name_raw: &str,
    item_to_slot: &str,
    slot_idx: usize,
    variant_override: Option<VariantSelection>,
) -> Result<String, String> {
    let slot_name = normalize_slot_name(slot_name_raw);
    let cap = slot_capacity(slot_name);
    let clamped_idx = slot_idx.min(cap.saturating_sub(1));

    let normalized_template = if item_to_slot.trim().is_empty() {
        String::new()
    } else if item_to_slot.contains(':') {
        item_to_slot.trim().to_string()
    } else {
        format!(
            "{}:{}",
            default_prefix_for_slot(slot_name),
            item_to_slot.trim()
        )
    };

    if slot_name == "Dance" && crate::locker_checker::is_parent_attached_built_in_emote(&normalized_template) {
        return Err(
            "Built-in emotes stay bound to their outfit and cannot be equipped separately."
                .to_string(),
        );
    }

    let athena = vault
        .profiles
        .get_mut("athena")
        .ok_or_else(|| "athena profile missing".to_string())?;

    if !normalized_template.is_empty() && !items_contain_template(&athena.items, &normalized_template) {
        let bare = normalized_template
            .split(':')
            .last()
            .unwrap_or(&normalized_template);
        let variants_json = variant_override
            .as_ref()
            .map(|v| json!([v]))
            .unwrap_or_else(|| json!([]));
        athena.items.insert(
            normalized_template.clone(),
            McpItem {
                template_id: normalized_template.clone(),
                attributes: json!({
                    "item_seen": true,
                    "variants": variants_json,
                    "name": bare
                }),
                quantity: 1,
            },
        );
    }

    if let Some(locker) = athena.items.get_mut(locker_id) {
        if let Some(slots) = locker
            .attributes
            .get_mut("locker_slots_data")
            .and_then(|d| d.get_mut("slots"))
            .and_then(|s| s.as_object_mut())
        {
            for &required in ALL_ATHENA_SLOTS {
                let req_cap = slot_capacity(required);
                slots
                    .entry(required.to_string())
                    .or_insert_with(|| json!({ "items": vec![""; req_cap], "activeVariants": [] }));
            }

            let entry = slots
                .entry(slot_name.to_string())
                .or_insert_with(|| json!({ "items": vec![""; cap], "activeVariants": [] }));
            if let Some(arr) = entry.get_mut("items").and_then(|i| i.as_array_mut()) {
                while arr.len() < cap {
                    arr.push(json!(""));
                }
                arr[clamped_idx] = json!(normalized_template);
            }
            if let Some(ref var_sel) = variant_override {
                entry["activeVariants"] = json!([{
                    "variants": [{
                        "channel": var_sel.channel,
                        "active": var_sel.active,
                        "owned": var_sel.owned
                    }]
                }]);
            }
        }
    }

    if let Some(attrs) = athena.stats.get_mut("attributes").and_then(|v| v.as_object_mut()) {
        apply_br_customization_slot(attrs, slot_name, &normalized_template, clamped_idx);
    }

    athena.rvn += 1;
    athena.command_revision += 1;
    athena.updated = Utc::now();

    let active_v4_id = vault.active_locker_v4_id.clone();
    if let Some(loadout) = vault.locker_v4_loadouts.get_mut(&active_v4_id) {
        let new_entry = if normalized_template.is_empty() {
            None
        } else {
            Some(LockerV4SlotEntry {
                item_id: normalized_template.clone(),
                template_id: normalized_template.clone(),
                variants: variant_override.into_iter().collect(),
                lego_style_id: None,
            })
        };
        match slot_name {
            "Character" => loadout.slots.character = new_entry,
            "Backpack" => loadout.slots.backpack = new_entry,
            "Pickaxe" => loadout.slots.pickaxe = new_entry,
            "Glider" => loadout.slots.glider = new_entry,
            "SkyDiveContrail" => loadout.slots.skydive_contrail = new_entry,
            "MusicPack" => loadout.slots.music_pack = new_entry,
            "LoadingScreen" => loadout.slots.loading_screen = new_entry,
            "Shoes" => loadout.slots.shoes = new_entry,
            "CarBody" => loadout.slots.vehicle_body = new_entry,
            "CarSkin" => loadout.slots.car_skin = new_entry,
            "CarWheel" => loadout.slots.vehicle_wheel = new_entry,
            "CarTrail" => loadout.slots.car_trail = new_entry,
            "CarBoost" => loadout.slots.vehicle_boost = new_entry,
            "Guitar" => loadout.slots.instrument_guitar = new_entry,
            "Bass" => loadout.slots.instrument_bass = new_entry,
            "Drums" => loadout.slots.instrument_drums = new_entry,
            "Keyboard" => loadout.slots.instrument_keytar = new_entry,
            "Microphone" => loadout.slots.instrument_mic = new_entry,
            "Dance" => {
                while loadout.slots.dance.len() < 6 {
                    loadout.slots.dance.push(None);
                }
                loadout.slots.dance[clamped_idx] = new_entry;
            }
            "ItemWrap" => {
                while loadout.slots.item_wrap.len() < 7 {
                    loadout.slots.item_wrap.push(None);
                }
                loadout.slots.item_wrap[clamped_idx] = new_entry;
            }
            "JamTrack" => {
                while loadout.slots.jam_tracks.len() < 8 {
                    loadout.slots.jam_tracks.push(None);
                }
                loadout.slots.jam_tracks[clamped_idx] = new_entry;
            }
            _ => {}
        }
        loadout.updated_at = Utc::now();
    }

    Ok(normalized_template)
}

/// Grant every official banner icon and color to the athena profile.
/// Returns the number of newly added items.
pub fn grant_all_banners(vault: &mut AccountVault) -> usize {
    let Some(athena) = vault.profiles.get_mut("athena") else {
        return 0;
    };
    let mut added = 0usize;
    for icon in crate::banner_catalog::BANNER_ICON_IDS {
        let tid = format!("HomebaseBannerIcon:{icon}");
        if !athena.items.contains_key(&tid) {
            athena.items.insert(
                tid.clone(),
                McpItem {
                    template_id: tid,
                    attributes: json!({ "item_seen": true }),
                    quantity: 1,
                },
            );
            added += 1;
        }
    }
    for color in crate::banner_catalog::BANNER_COLOR_IDS {
        let tid = format!("HomebaseBannerColor:{color}");
        if !athena.items.contains_key(&tid) {
            athena.items.insert(
                tid.clone(),
                McpItem {
                    template_id: tid,
                    attributes: json!({ "item_seen": true }),
                    quantity: 1,
                },
            );
            added += 1;
        }
    }
    if added > 0 {
        athena.rvn += 1;
        athena.command_revision += 1;
        athena.updated = Utc::now();
    }
    added
}

pub fn set_cosmetic_locker_banner(
    vault: &mut AccountVault,
    locker_id: &str,
    banner_icon: &str,
    banner_color: &str,
) -> Result<(), String> {
    let icon = if banner_icon.trim().is_empty() {
        None
    } else {
        Some(
            crate::banner_catalog::canonical_banner_icon(banner_icon)
                .ok_or_else(|| format!("Unknown banner icon: {}", banner_icon.trim()))?,
        )
    };
    let color = if banner_color.trim().is_empty() {
        None
    } else {
        Some(
            crate::banner_catalog::canonical_banner_color(banner_color)
                .ok_or_else(|| format!("Unknown banner color: {}", banner_color.trim()))?,
        )
    };
    if icon.is_none() && color.is_none() {
        return Err("Banner icon or color is required".to_string());
    }

    let now = Utc::now();
    let athena = vault
        .profiles
        .get_mut("athena")
        .ok_or_else(|| "athena profile missing".to_string())?;
    if let Some(icon_id) = icon {
        let tid = format!("HomebaseBannerIcon:{icon_id}");
        athena.items.entry(tid.clone()).or_insert(McpItem {
            template_id: tid,
            attributes: json!({ "item_seen": true }),
            quantity: 1,
        });
    }
    if let Some(color_id) = color {
        let tid = format!("HomebaseBannerColor:{color_id}");
        athena.items.entry(tid.clone()).or_insert(McpItem {
            template_id: tid,
            attributes: json!({ "item_seen": true }),
            quantity: 1,
        });
    }
    if let Some(locker) = athena.items.get_mut(locker_id) {
        if let Some(obj) = locker.attributes.as_object_mut() {
            if let Some(icon_id) = icon {
                obj.insert("banner_icon_template".to_string(), json!(icon_id));
            }
            if let Some(color_id) = color {
                obj.insert("banner_color_template".to_string(), json!(color_id));
            }
        }
    }
    if let Some(attrs) = athena.stats.get_mut("attributes").and_then(|v| v.as_object_mut()) {
        if let Some(icon_id) = icon {
            attrs.insert("banner_icon".to_string(), json!(icon_id));
        }
        if let Some(color_id) = color {
            attrs.insert("banner_color".to_string(), json!(color_id));
        }
    }
    athena.rvn += 1;
    athena.command_revision += 1;
    athena.updated = now;

    // The homebase banner in common_core follows the Battle Royale banner.
    if let Some(common_core) = vault.profiles.get_mut("common_core") {
        let mut changed = false;
        if let Some(attrs) = common_core.stats.get_mut("attributes").and_then(|v| v.as_object_mut()) {
            if !attrs.get("homebase").is_some_and(|v| v.is_object()) {
                attrs.insert("homebase".to_string(), json!({}));
            }
            if let Some(homebase) = attrs.get_mut("homebase").and_then(|v| v.as_object_mut()) {
                if let Some(icon_id) = icon {
                    homebase.insert("bannerIconId".to_string(), json!(icon_id));
                    changed = true;
                }
                if let Some(color_id) = color {
                    homebase.insert("bannerColorId".to_string(), json!(color_id));
                    changed = true;
                }
            }
        }
        if changed {
            common_core.rvn += 1;
            common_core.command_revision += 1;
            common_core.updated = now;
        }
    }
    Ok(())
}

pub fn set_cosmetic_locker_name(
    vault: &mut AccountVault,
    locker_id: &str,
    locker_name: &str,
) -> Result<(), String> {
    let clean_name = locker_name.trim();
    if clean_name.is_empty() || clean_name.len() > 64 {
        return Err("Locker name must be between 1 and 64 characters".to_string());
    }
    let athena = vault
        .profiles
        .get_mut("athena")
        .ok_or_else(|| "athena profile missing".to_string())?;
    if let Some(locker) = athena.items.get_mut(locker_id) {
        if let Some(obj) = locker.attributes.as_object_mut() {
            obj.insert("locker_name".to_string(), json!(clean_name));
        }
    }
    athena.rvn += 1;
    athena.command_revision += 1;
    athena.updated = Utc::now();
    Ok(())
}

pub fn unlock_stw_pickaxes(vault: &mut AccountVault) -> usize {
    let pickaxes = [
        ("AthenaPickaxe:Pickaxe_ID_013_Basic", "Ol' Woody"),
        ("AthenaPickaxe:Pickaxe_ID_014_T2", "Old Faithful"),
        ("AthenaPickaxe:Pickaxe_ID_015_T3", "Basic Basher"),
        ("AthenaPickaxe:Pickaxe_ID_016_T4", "Tech Axe"),
        ("AthenaPickaxe:Pickaxe_ID_017_T5", "Hydraulic Wrecker"),
        ("AthenaPickaxe:Pickaxe_ID_018_T6", "Laser Pick"),
        ("AthenaPickaxe:Pickaxe_ID_019_T7", "Axehammer"),
    ];
    let Some(athena) = vault.profiles.get_mut("athena") else {
        return 0;
    };
    let mut granted = 0usize;
    for (tid, label) in pickaxes {
        if !items_contain_template(&athena.items, tid) {
            athena.items.insert(
                tid.to_string(),
                McpItem {
                    template_id: tid.to_string(),
                    attributes: json!({
                        "item_seen": true,
                        "display_name": label,
                        "stw_bridge": true
                    }),
                    quantity: 1,
                },
            );
            granted += 1;
        }
    }
    athena.rvn += 1;
    athena.command_revision += 1;
    athena.updated = Utc::now();
    granted
}

pub fn unlock_stw_banners(vault: &mut AccountVault) -> usize {
    let banners = [
        ("HomebaseBannerIcon:Banner_STW_Endurance_Stonewood", "Stonewood Endurance"),
        ("HomebaseBannerIcon:Banner_STW_Endurance_Plankerton", "Plankerton Endurance"),
        ("HomebaseBannerIcon:Banner_STW_Endurance_Canny", "Canny Valley Endurance"),
        ("HomebaseBannerIcon:Banner_STW_Endurance_Twine", "Twine Peaks Endurance"),
        ("HomebaseBannerIcon:Banner_STW_Frostnite", "Frostnite 128"),
        ("HomebaseBannerIcon:Banner_STW_Dungeons", "Dungeons Explorer"),
        ("HomebaseBannerIcon:Banner_STW_HitTheRoad", "Hit the Road"),
        ("HomebaseBannerIcon:Banner_Founder_Standard", "Founder Standard"),
        ("HomebaseBannerIcon:Banner_Founder_Deluxe", "Founder Deluxe"),
        ("HomebaseBannerIcon:Banner_Founder_SuperDeluxe", "Founder Super Deluxe"),
        ("HomebaseBannerIcon:Banner_Founder_Limited", "Founder Limited"),
        ("HomebaseBannerIcon:Banner_Founder_Ultimate", "Founder Ultimate"),
    ];
    let mut granted = 0usize;
    for profile_name in ["common_core", "athena"] {
        if let Some(prof) = vault.profiles.get_mut(profile_name) {
            for (tid, label) in banners {
                if !items_contain_template(&prof.items, tid) {
                    prof.items.insert(
                        tid.to_string(),
                        McpItem {
                            template_id: tid.to_string(),
                            attributes: json!({
                                "item_seen": true,
                                "display_name": label,
                                "stw_banner": true
                            }),
                            quantity: 1,
                        },
                    );
                    if profile_name == "athena" {
                        granted += 1;
                    }
                }
            }
            prof.rvn += 1;
            prof.command_revision += 1;
            prof.updated = Utc::now();
        }
    }
    granted
}

pub fn grant_founder_cosmetics(vault: &mut AccountVault) -> usize {
    let founder_items = [
        ("AthenaCharacter:CID_017_Athena_Commando_M", "Warpaint (Founder Reference)"),
        ("AthenaCharacter:CID_095_Athena_Commando_M_Founder", "Warpaint"),
        ("AthenaCharacter:CID_018_Athena_Commando_F", "Rose Team Leader (Founder Reference)"),
        ("AthenaCharacter:CID_096_Athena_Commando_F_Founder", "Rose Team Leader"),
        ("AthenaBackpack:BID_049_FounderMale", "Pursuit"),
        ("AthenaBackpack:BID_050_FounderFemale", "Skirmish"),
        ("AthenaGlider:Glider_Warthog", "Mako / Founder Reference"),
        ("AthenaGlider:FounderGlider", "Founder's Glider"),
        ("AthenaGlider:Glider_Founder_Umbrella", "Founder's Umbrella"),
    ];
    let Some(athena) = vault.profiles.get_mut("athena") else {
        return 0;
    };
    let mut granted = 0usize;
    for (tid, label) in founder_items {
        if !items_contain_template(&athena.items, tid) {
            athena.items.insert(
                tid.to_string(),
                McpItem {
                    template_id: tid.to_string(),
                    attributes: json!({
                        "item_seen": true,
                        "display_name": label,
                        "founder_exclusive": true
                    }),
                    quantity: 1,
                },
            );
            granted += 1;
        }
    }
    athena.rvn += 1;
    athena.command_revision += 1;
    athena.updated = Utc::now();
    granted
}

pub fn convert_stw_hero_to_athena_outfit(
    vault: &mut AccountVault,
    hero_id_raw: &str,
    offline_sandbox_mode: bool,
) -> Result<String, String> {
    if !offline_sandbox_mode && vault.progression_mode != ProgressionMode::UnlockAll {
        return Err(
            "Converting STW Heroes to Athena Outfits requires Offline or Sandbox mode.".to_string(),
        );
    }
    let clean_bare = hero_id_raw.split(':').last().unwrap_or(hero_id_raw).trim();
    let safe_bare = sanitize_asset_segment(clean_bare)?;

    let campaign_has_hero = vault
        .profiles
        .get("campaign")
        .is_some_and(|camp| {
            items_contain_template(&camp.items, &format!("Hero:{safe_bare}"))
                || items_contain_template(&camp.items, &safe_bare)
        });
    if !campaign_has_hero && vault.progression_mode != ProgressionMode::UnlockAll {
        return Err(format!("Hero '{safe_bare}' is not unlocked in your STW Campaign profile."));
    }

    let suffix = safe_bare
        .strip_prefix("HID_")
        .or_else(|| safe_bare.strip_prefix("hid_"))
        .unwrap_or(&safe_bare);
    let target_template = format!("AthenaCharacter:CID_{suffix}");

    let athena = vault
        .profiles
        .get_mut("athena")
        .ok_or_else(|| "athena profile missing".to_string())?;
    athena.items.insert(
        target_template.clone(),
        McpItem {
            template_id: target_template.clone(),
            attributes: json!({
                "item_seen": true,
                "converted_from_stw_hero": safe_bare,
                "sandbox_hero_bridge": true
            }),
            quantity: 1,
        },
    );
    athena.rvn += 1;
    athena.command_revision += 1;
    athena.updated = Utc::now();
    Ok(target_template)
}

pub fn grant_all_clean_cosmetics(
    vault: &mut AccountVault,
    entries: &[AssetManifestEntry],
) -> Result<(usize, usize), String> {
    let _ = grant_all_banners(vault);
    let athena = vault
        .profiles
        .get_mut("athena")
        .ok_or_else(|| "athena profile missing".to_string())?;
    let mut added = 0usize;
    let mut skipped = 0usize;

    for entry in entries {
        if !entry.clean_released
            || is_blocked_cosmetic_name_or_id(&entry.bare_id, &entry.name)
            || entry.source_png_url.is_none()
            || crate::locker_checker::is_parent_attached_built_in_emote(&entry.template_id)
        {
            skipped += 1;
            continue;
        }
        if items_contain_template(&athena.items, &entry.template_id) {
            skipped += 1;
            continue;
        }
        athena.items.insert(
            entry.template_id.clone(),
            McpItem {
                template_id: entry.template_id.clone(),
                attributes: json!({
                    "item_seen": true,
                    "display_name": entry.name,
                    "clean_release_verified": true
                }),
                quantity: 1,
            },
        );
        added += 1;
    }

    if added > 0 {
        athena.rvn += 1;
        athena.command_revision += 1;
        athena.updated = Utc::now();
    }

    Ok((added, skipped))
}

pub fn snapshot_preset_from_vault(account_id: &str, name: &str, vault: &AccountVault) -> CosmeticPreset {
    let attrs = vault
        .profiles
        .get("athena")
        .and_then(|p| p.stats.get("attributes"));
    let get_str = |k: &str| {
        attrs
            .and_then(|a| a.get(k))
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToString::to_string)
    };
    let emotes = attrs
        .and_then(|a| a.get("favorite_dance"))
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .map(|x| x.as_str().unwrap_or("").to_string())
                .collect()
        })
        .unwrap_or_default();
    let wrap = attrs
        .and_then(|a| a.get("favorite_itemwraps"))
        .and_then(|v| v.as_array())
        .and_then(|arr| arr.first())
        .and_then(|x| x.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToString::to_string);
    let locker_attrs = vault
        .profiles
        .get("athena")
        .and_then(|p| p.items.get("CosmeticLocker:cosmeticlocker_athena"))
        .map(|l| &l.attributes);

    CosmeticPreset {
        account_id: account_id.to_string(),
        name: name.trim().to_string(),
        character: get_str("favorite_character"),
        backpack: get_str("favorite_backpack"),
        pickaxe: get_str("favorite_pickaxe"),
        glider: get_str("favorite_glider"),
        contrail: get_str("favorite_skydivecontrail"),
        wrap,
        kicks: get_str("favorite_shoes"),
        emotes,
        banner_icon: locker_attrs
            .and_then(|a| a.get("banner_icon_template"))
            .and_then(|v| v.as_str())
            .map(ToString::to_string),
        banner_color: locker_attrs
            .and_then(|a| a.get("banner_color_template"))
            .and_then(|v| v.as_str())
            .map(ToString::to_string),
        updated_at: Utc::now(),
    }
}

pub fn apply_preset_to_vault(vault: &mut AccountVault, preset: &CosmeticPreset) -> Result<(), String> {
    let locker = "CosmeticLocker:cosmeticlocker_athena";
    if let Some(ref c) = preset.character {
        let _ = apply_slot_to_vault(vault, locker, "Character", c, 0, None)?;
    }
    if let Some(ref b) = preset.backpack {
        let _ = apply_slot_to_vault(vault, locker, "Backpack", b, 0, None)?;
    }
    if let Some(ref p) = preset.pickaxe {
        let _ = apply_slot_to_vault(vault, locker, "Pickaxe", p, 0, None)?;
    }
    if let Some(ref g) = preset.glider {
        let _ = apply_slot_to_vault(vault, locker, "Glider", g, 0, None)?;
    }
    if let Some(ref ct) = preset.contrail {
        let _ = apply_slot_to_vault(vault, locker, "SkyDiveContrail", ct, 0, None)?;
    }
    if let Some(ref k) = preset.kicks {
        let _ = apply_slot_to_vault(vault, locker, "Shoes", k, 0, None)?;
    }
    if let Some(ref w) = preset.wrap {
        for idx in 0..7 {
            let _ = apply_slot_to_vault(vault, locker, "ItemWrap", w, idx, None)?;
        }
    }
    for (idx, emote) in preset.emotes.iter().take(6).enumerate() {
        let _ = apply_slot_to_vault(vault, locker, "Dance", emote, idx, None)?;
    }
    if preset.banner_icon.is_some() || preset.banner_color.is_some() {
        set_cosmetic_locker_banner(
            vault,
            locker,
            preset.banner_icon.as_deref().unwrap_or(""),
            preset.banner_color.as_deref().unwrap_or(""),
        )?;
    }
    Ok(())
}
