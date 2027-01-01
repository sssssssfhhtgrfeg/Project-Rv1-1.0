//! v44.10+ lobby tabs: 4 passes, quests + SpriteDeck, Compete, Career,
//! Search & Library, LEGO/Festival persistence and custom 1v1 arenas.
//!
//! Everything here works on `AccountVault` and is persisted in the isolated
//! `offline_vault.redb` / `online_vault.redb` vault. No Epic service is used.

use chrono::{Duration, Utc};
use project_r_shared::{
    normalize_pass_key, AccountVault, CompeteScoreEntry, CreativeIslandSlot, LobbyPassState,
    LobbyState, LobbyPassesState, ProgressionMode, RecentlyPlayedEntry, ReplayEntry,
    SpriteDeckEntry,
};
use serde_json::{json, Value};
use uuid::Uuid;

pub const PASS_XP_PER_LEVEL: u64 = 80_000;
pub const TIER_SKIP_COST_VBUCKS: i64 = 150;
pub const MAX_WALLET_VBUCKS: i64 = 250_000;

pub struct PassDef {
    pub id: &'static str,
    pub name: &'static str,
    pub max_level: u32,
    pub premium_cost: i64,
    pub reward_step: u32,
    pub milestones: &'static [(&'static str, u32)],
}

pub const PASS_DEFS: &[PassDef] = &[
    PassDef {
        id: "infinite_battle_pass",
        name: "Infinite Battle Pass",
        max_level: 200,
        premium_cost: 950,
        reward_step: 1,
        milestones: &[
            ("Doomsday Thor", 20),
            ("Shakira", 40),
            ("Rosie", 60),
            ("Wall Warden Peely", 80),
            ("Doomsday Thor Gold Style", 120),
            ("Infinite Super Styles", 160),
            ("Infinite Aura", 200),
        ],
    },
    PassDef {
        id: "og_pass",
        name: "OG Pass",
        max_level: 100,
        premium_cost: 950,
        reward_step: 2,
        milestones: &[
            ("OG Chapter 1 Classic Outfit", 20),
            ("OG Classic Pickaxe", 50),
            ("OG Remix Outfit", 100),
        ],
    },
    PassDef {
        id: "lego_pass",
        name: "LEGO Pass",
        max_level: 100,
        premium_cost: 950,
        reward_step: 2,
        milestones: &[
            ("LEGO Odyssey Village Kit", 20),
            ("LEGO Brick Life Outfit", 50),
            ("LEGO Odyssey Boss Mount", 100),
        ],
    },
    PassDef {
        id: "festival_pass",
        name: "Festival Pass",
        max_level: 100,
        premium_cost: 1800,
        reward_step: 2,
        milestones: &[
            ("Festival Jam Track", 20),
            ("Festival Main Stage Emote", 50),
            ("Festival Encore Outfit", 100),
        ],
    },
];

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PassReward {
    pub tier: u32,
    pub free_battle_stars: u32,
    pub free_xp: u64,
    pub premium_title: String,
    pub premium_cosmetic: bool,
    pub premium_battle_stars: u32,
    pub premium_xp: u64,
}

pub fn pass_def(pass_id: &str) -> Option<&'static PassDef> {
    let key = normalize_pass_key(pass_id);
    PASS_DEFS.iter().find(|d| {
        d.id == key
            || normalize_pass_key(d.id) == key
            || d.name.eq_ignore_ascii_case(pass_id.trim())
    })
}

pub fn pass_rewards(def: &PassDef) -> Vec<PassReward> {
    let mut out = Vec::new();
    let step = def.reward_step.max(1);
    let mut tier = step;
    while tier <= def.max_level {
        let milestone = def
            .milestones
            .iter()
            .find(|(_, t)| *t == tier)
            .map(|(name, _)| *name);
        let (premium_title, premium_cosmetic, premium_stars, premium_xp) = match milestone {
            Some(name) => (format!("{name} Outfit"), true, 0, 0),
            None => ("10 Battle Stars".to_string(), false, 10, 2_500),
        };
        out.push(PassReward {
            tier,
            free_battle_stars: 5,
            free_xp: 1_000,
            premium_title,
            premium_cosmetic,
            premium_battle_stars: premium_stars,
            premium_xp,
        });
        tier += step;
    }
    out
}

pub fn rewards_payload(def: &PassDef) -> Vec<Value> {
    pass_rewards(def)
        .into_iter()
        .map(|r| {
            json!({
                "tier": r.tier,
                "free": {
                    "type": "battle_stars",
                    "title": format!("{} Battle Stars", r.free_battle_stars),
                    "battleStars": r.free_battle_stars,
                    "xp": r.free_xp,
                },
                "premium": {
                    "type": if r.premium_cosmetic { "cosmetic" } else { "battle_stars" },
                    "title": r.premium_title,
                    "battleStars": r.premium_battle_stars,
                    "xp": r.premium_xp,
                }
            })
        })
        .collect()
}

/// Every v44.10+ SpriteDeck entry.
pub struct SpriteDef {
    pub id: &'static str,
    pub name: &'static str,
    pub element: &'static str,
    pub variants: &'static [&'static str],
}

pub const SPRITE_ROSTER: &[SpriteDef] = &[
    SpriteDef { id: "sprite_fin", name: "Fin", element: "water", variants: &["Infinite Fin", "Frozen Fin", "Gold", "Galaxy", "Holofoil"] },
    SpriteDef { id: "sprite_air", name: "Air Sprite", element: "air", variants: &["Base", "Gold", "Galaxy", "Holofoil"] },
    SpriteDef { id: "sprite_water", name: "Water Sprite", element: "water", variants: &["Base", "Gold", "Gummy", "Galaxy", "Holofoil", "Quack", "Gem"] },
    SpriteDef { id: "sprite_earth", name: "Earth Sprite", element: "earth", variants: &["Base", "Gold", "Gummy", "Galaxy", "Cube", "Gem"] },
    SpriteDef { id: "sprite_fire", name: "Fire Sprite", element: "fire", variants: &["Base", "Gold", "Gummy", "Galaxy", "Holofoil", "Cube"] },
    SpriteDef { id: "sprite_void", name: "Void / Cube Sprite", element: "void", variants: &["Base", "Cube", "Demon", "Cursed"] },
    SpriteDef { id: "sprite_woodsprite", name: "Woodsprite", element: "earth", variants: &["Base", "Sakura", "Jade"] },
    SpriteDef { id: "sprite_plushie", name: "Sprite Plushie", element: "neutral", variants: &["Base", "Gummy"] },
    SpriteDef { id: "sprite_pixie", name: "Pixie Sprite", element: "air", variants: &["Base", "Neon"] },
    SpriteDef { id: "sprite_honey", name: "Honey Sprite", element: "earth", variants: &["Base", "Gold", "Gummy"] },
];

/// Infinite elimination milestones shown on the SpriteDeck.
pub const INFINITE_MILESTONES: &[u32] = &[1, 10, 25, 50, 100, 250, 500, 1000, 2500];
pub const MILESTONE_STAR_REWARD: u32 = 50;

pub struct CompeteEventDef {
    pub id: &'static str,
    pub name: &'static str,
    pub description: &'static str,
    pub mode: &'static str,
    pub rounds: u32,
}

pub const COMPETE_EVENTS: &[CompeteEventDef] = &[
    CompeteEventDef {
        id: "ranked_cup",
        name: "Ranked Cup",
        description: "Local Ranked Cup. Placement points plus one point per elimination.",
        mode: "battle_royale",
        rounds: 10,
    },
    CompeteEventDef {
        id: "cash_cup",
        name: "Cash Cup",
        description: "Local Cash Cup leaderboard. No real money is involved.",
        mode: "zero_build",
        rounds: 10,
    },
    CompeteEventDef {
        id: "fncs_major",
        name: "FNCS Major",
        description: "Local FNCS-style Major leaderboard with three qualifying rounds.",
        mode: "battle_royale",
        rounds: 3,
    },
];

fn touch_athena(vault: &mut AccountVault, reason: &str) {
    let summary = lobby_summary(vault);
    let level = vault.battle_pass_level;
    let stars = vault.battle_stars;
    if let Some(athena) = vault.profiles.get_mut("athena") {
        if let Some(attrs) = athena.stats.get_mut("attributes").and_then(|v| v.as_object_mut()) {
            attrs.insert("lobby_updated_reason".to_string(), json!(reason));
            attrs.insert("accountLevel".to_string(), json!(level));
            attrs.insert("level".to_string(), json!(level));
            attrs.insert("book_level".to_string(), json!(level));
            attrs.insert("battlestars".to_string(), json!(stars));
            attrs.insert("lobby".to_string(), summary);
        }
        athena.rvn += 1;
        athena.command_revision += 1;
        athena.updated = Utc::now();
    }
    vault.updated_at = Utc::now();
}

/// Compact lobby state attached to the `athena` profile attributes.
pub fn lobby_summary(vault: &AccountVault) -> Value {
    json!({
        "passes": {
            "infinite": { "level": vault.lobby.passes.infinite.level, "premium": vault.lobby.passes.infinite.premium },
            "og": { "level": vault.lobby.passes.og.level, "premium": vault.lobby.passes.og.premium },
            "lego": { "level": vault.lobby.passes.lego.level, "premium": vault.lobby.passes.lego.premium },
            "festival": { "level": vault.lobby.passes.festival.level, "premium": vault.lobby.passes.festival.premium },
        },
        "spritedeck": {
            "discovered": vault.lobby.spritedeck.sprites.values().filter(|s| s.discovered).count(),
            "infiniteEliminations": vault.lobby.spritedeck.infinite_eliminations,
            "milestonesClaimed": vault.lobby.spritedeck.milestones_claimed,
        },
        "favorites": vault.lobby.favorites,
        "competes": vault.lobby.compete_scores.len(),
        "replays": vault.lobby.replays.len(),
    })
}

fn default_pass_state(def: &PassDef, unlock_all: bool) -> LobbyPassState {
    LobbyPassState {
        id: def.id.to_string(),
        name: def.name.to_string(),
        level: if unlock_all { def.max_level } else { 1 },
        xp: 0,
        premium: unlock_all,
        claimed_tiers: Vec::new(),
        tier_skips: 0,
        updated_at: Some(Utc::now()),
    }
}

fn default_legos() -> Value {
    json!({
        "odyssey": {
            "world": "LEGO Fortnite Odyssey",
            "seed": "projectr-odyssey-v44",
            "villages": 0,
            "structures": 0,
            "bossesDefeated": [],
            "lastSavedAt": null
        },
        "brick_life": {
            "world": "LEGO Fortnite Brick Life",
            "city": "Brick Bay",
            "homePlot": null,
            "jobsCompleted": 0,
            "coins": 0,
            "lastSavedAt": null
        }
    })
}

fn default_festival() -> Value {
    json!({
        "main_stage_best_score": 0,
        "main_stage_plays": 0,
        "jam_stage_mixes": 0,
        "songs": {},
        "instruments": {
            "guitar": 1,
            "bass": 1,
            "drums": 1,
            "mic": 1,
            "keytar": 1
        },
        "lastPlayedAt": null
    })
}

pub fn default_arena_settings() -> Value {
    json!({
        "arena_1v1": true,
        "autoResetSeconds": 30,
        "buildReset": true,
        "resetOnElimination": true,
        "unlimitedMats": false,
        "unlimitedAmmo": false,
        "loadout": "1v1_shotgun",
        "loadouts": ["1v1_shotgun", "1v1_rho", "1v1_boxfight", "custom"]
    })
}

pub fn default_lobby_state(mode: ProgressionMode) -> LobbyState {
    let unlock_all = mode == ProgressionMode::UnlockAll;
    let mut sprites = std::collections::BTreeMap::new();
    for def in SPRITE_ROSTER {
        sprites.insert(
            def.id.to_string(),
            SpriteDeckEntry {
                id: def.id.to_string(),
                element: def.element.to_string(),
                discovered: unlock_all,
                variant: if unlock_all { def.variants[0].to_string() } else { String::new() },
                mastery: if unlock_all { "fully_mastered".to_string() } else { "uncollected".to_string() },
                eliminations: 0,
            },
        );
    }
    LobbyState {
        passes: LobbyPassesState {
            infinite: default_pass_state(&PASS_DEFS[0], unlock_all),
            og: default_pass_state(&PASS_DEFS[1], unlock_all),
            lego: default_pass_state(&PASS_DEFS[2], unlock_all),
            festival: default_pass_state(&PASS_DEFS[3], unlock_all),
        },
        spritedeck: project_r_shared::SpriteDeckState {
            sprites,
            infinite_eliminations: if unlock_all { *INFINITE_MILESTONES.last().unwrap_or(&0) } else { 0 },
            milestones_claimed: if unlock_all { INFINITE_MILESTONES.to_vec() } else { Vec::new() },
            updated_at: Some(Utc::now()),
        },
        favorites: Vec::new(),
        recently_played: Vec::new(),
        compete_scores: Vec::new(),
        replays: Vec::new(),
        lego: default_legos(),
        festival: default_festival(),
        arena: default_arena_settings(),
        competitive: crate::competitive::default_state(1),
    }
}

/// Fill missing lobby state on vaults created before V4 or upgraded from older saves.
pub fn ensure_lobby_state(vault: &mut AccountVault) {
    let unlock_all = vault.progression_mode == ProgressionMode::UnlockAll;
    let defaults = default_lobby_state(vault.progression_mode);

    if vault.lobby.passes.infinite.id.is_empty() {
        vault.lobby.passes.infinite = defaults.passes.infinite.clone();
    }
    if vault.lobby.passes.og.id.is_empty() {
        vault.lobby.passes.og = defaults.passes.og.clone();
    }
    if vault.lobby.passes.lego.id.is_empty() {
        vault.lobby.passes.lego = defaults.passes.lego.clone();
    }
    if vault.lobby.passes.festival.id.is_empty() {
        vault.lobby.passes.festival = defaults.passes.festival.clone();
    }
    if vault.lobby.spritedeck.sprites.is_empty() {
        vault.lobby.spritedeck.sprites = defaults.spritedeck.sprites.clone();
    } else {
        for def in SPRITE_ROSTER {
            vault
                .lobby
                .spritedeck
                .sprites
                .entry(def.id.to_string())
                .or_insert_with(|| SpriteDeckEntry {
                    id: def.id.to_string(),
                    element: def.element.to_string(),
                    discovered: unlock_all,
                    variant: if unlock_all { def.variants[0].to_string() } else { String::new() },
                    mastery: if unlock_all { "fully_mastered".to_string() } else { "uncollected".to_string() },
                    eliminations: 0,
                });
        }
    }
    if vault.lobby.lego.is_null() {
        vault.lobby.lego = defaults.lego.clone();
    }
    if vault.lobby.festival.is_null() {
        vault.lobby.festival = defaults.festival.clone();
    }
    if vault.lobby.arena.is_null() {
        vault.lobby.arena = defaults.arena.clone();
    }
    if vault.quests.is_empty() {
        vault.quests = crate::catalog::preseeded_quests();
    } else {
        for quest in crate::catalog::preseeded_quests() {
            if !vault.quests.iter().any(|q| q.quest_id == quest.quest_id) {
                vault.quests.push(quest);
            }
        }
    }
    if unlock_all {
        for def in PASS_DEFS {
            if let Some(p) = vault.lobby.passes.get_mut(def.id) {
                if p.level < def.max_level {
                    p.level = def.max_level;
                }
                p.premium = true;
            }
        }
    }
    crate::competitive::ensure_competitive_state(vault);
}

fn add_pass_xp(pass: &mut LobbyPassState, max_level: u32, amount: u64) -> u32 {
    if amount == 0 || pass.level >= max_level {
        if pass.level >= max_level {
            pass.xp = 0;
        }
        return 0;
    }
    pass.xp = pass.xp.saturating_add(amount);
    let mut gained = 0u32;
    while pass.xp >= PASS_XP_PER_LEVEL && pass.level < max_level {
        pass.xp -= PASS_XP_PER_LEVEL;
        pass.level += 1;
        gained += 1;
    }
    if pass.level >= max_level {
        pass.xp = 0;
    }
    pass.updated_at = Some(Utc::now());
    gained
}

/// Award pass XP from a match. Returns the updated pass levels.
pub fn apply_match_xp(vault: &mut AccountVault, playlist_id: &str, xp: u64) -> Value {
    ensure_lobby_state(vault);
    let lower = playlist_id.to_ascii_lowercase();
    let (infinite_xp, og_xp, lego_xp, festival_xp) = if lower.contains("lego") {
        (xp / 4, 0, xp, 0)
    } else if lower.contains("festival") || lower.contains("pilgrim") {
        (xp / 4, 0, 0, xp)
    } else if lower.contains("creative") || lower.contains("playground") {
        (xp / 2, xp / 4, xp / 4, xp / 4)
    } else if lower.contains("campaign") || lower.contains("stw") || lower.contains("outpost") || lower.contains("survivor") || lower.contains("ventures") || lower.contains("dungeon") || lower.contains("stormking") || lower.contains("endurance") {
        (xp / 2, 0, 0, 0)
    } else if lower.contains("og_") || lower.contains("figment") {
        (xp, xp, 0, 0)
    } else if lower.contains("papaya") || lower.contains("party") {
        (xp / 4, 0, 0, 0)
    } else {
        (xp, xp / 2, 0, 0)
    };

    let mut levels = serde_json::Map::new();
    for def in PASS_DEFS {
        let amount = match normalize_pass_key(def.id) {
            "infinite" => infinite_xp,
            "og" => og_xp,
            "lego" => lego_xp,
            "festival" => festival_xp,
            _ => 0,
        };
        if let Some(pass) = vault.lobby.passes.get_mut(def.id) {
            let gained = add_pass_xp(pass, def.max_level, amount);
            levels.insert(
                normalize_pass_key(def.id).to_string(),
                json!({ "level": pass.level, "levelUps": gained, "xp": pass.xp }),
            );
        }
    }
    let infinite_level = vault.lobby.passes.infinite.level;
    if vault.battle_pass_level < infinite_level {
        vault.battle_pass_level = infinite_level;
    }
    touch_athena(vault, "pass_xp");
    json!({ "passes": levels, "xpAwarded": xp })
}

#[derive(Debug, Clone)]
pub struct PassClaimOutcome {
    pub pass_id: String,
    pub tier: u32,
    pub battle_stars: u32,
    pub xp: u64,
    pub title: String,
    pub cosmetic_unlock: bool,
}

pub fn claim_pass_tier(
    vault: &mut AccountVault,
    pass_id: &str,
    tier: u32,
) -> Result<PassClaimOutcome, String> {
    ensure_lobby_state(vault);
    let def = pass_def(pass_id).ok_or_else(|| format!("Unknown pass: {pass_id}"))?;
    if tier == 0 || tier > def.max_level {
        return Err(format!("Tier {tier} is outside the {} range 1-{}.", def.name, def.max_level));
    }
    let reward = pass_rewards(def)
        .into_iter()
        .find(|r| r.tier == tier)
        .ok_or_else(|| format!("Tier {tier} has no reward on the {}.", def.name))?;
    let premium = {
        let pass = vault
            .lobby
            .passes
            .get(def.id)
            .ok_or_else(|| format!("Pass state missing for {}", def.name))?;
        if pass.level < tier {
            return Err(format!(
                "{} is level {}; tier {tier} is locked.",
                def.name, pass.level
            ));
        }
        if pass.is_claimed(tier) {
            return Err(format!("{} tier {tier} is already claimed.", def.name));
        }
        pass.premium
    };
    if reward.premium_cosmetic && !premium {
        return Err(format!(
            "{} tier {tier} needs the premium {}.",
            def.name, def.name
        ));
    }

    let battle_stars = reward.free_battle_stars
        + if premium { reward.premium_battle_stars } else { 0 };
    let xp = reward.free_xp + if premium { reward.premium_xp } else { 0 };
    let title = if premium {
        reward.premium_title.clone()
    } else {
        format!("{} Battle Stars", reward.free_battle_stars)
    };

    if let Some(pass) = vault.lobby.passes.get_mut(def.id) {
        pass.claimed_tiers.push(tier);
        pass.claimed_tiers.sort_unstable();
        pass.updated_at = Some(Utc::now());
    }
    vault.battle_stars = vault.battle_stars.saturating_add(battle_stars);
    vault.xp = vault.xp.saturating_add(xp);
    let infinite = vault.lobby.passes.infinite.level;
    if vault.battle_pass_level < infinite {
        vault.battle_pass_level = infinite;
    }
    touch_athena(vault, "pass_claim");
    Ok(PassClaimOutcome {
        pass_id: def.id.to_string(),
        tier,
        battle_stars,
        xp,
        title,
        cosmetic_unlock: reward.premium_cosmetic && premium,
    })
}

pub fn buy_pass_premium(
    vault: &mut AccountVault,
    pass_id: &str,
) -> Result<Value, String> {
    ensure_lobby_state(vault);
    let def = pass_def(pass_id).ok_or_else(|| format!("Unknown pass: {pass_id}"))?;
    let cost = def.premium_cost;
    let already = vault.lobby.passes.get(def.id).is_some_and(|p| p.premium);
    if already {
        return Err(format!("The premium {} is already unlocked.", def.name));
    }
    if vault.progression_mode != ProgressionMode::UnlockAll && vault.vbucks < cost {
        return Err(format!(
            "Insufficient V-Bucks: premium {} costs {cost}.",
            def.name
        ));
    }
    if vault.progression_mode != ProgressionMode::UnlockAll {
        vault.vbucks -= cost;
        if let Some(cc) = vault.profiles.get_mut("common_core") {
            if let Some(mtx) = cc.items.get_mut("Currency:MtxPurchased") {
                mtx.quantity = vault.vbucks;
            }
            cc.rvn += 1;
            cc.command_revision += 1;
            cc.updated = Utc::now();
        }
    }
    if let Some(pass) = vault.lobby.passes.get_mut(def.id) {
        pass.premium = true;
        pass.updated_at = Some(Utc::now());
    }
    touch_athena(vault, "pass_premium");
    Ok(json!({
        "passId": def.id,
        "premium": true,
        "cost": if vault.progression_mode == ProgressionMode::UnlockAll { 0 } else { cost },
        "vbucks": vault.vbucks,
    }))
}

/// Grant Battle Pass levels to every pass without charging V-Bucks (free Level Up packs).
pub fn grant_pass_levels(vault: &mut AccountVault, levels: u32) -> Value {
    ensure_lobby_state(vault);
    let mut passes = serde_json::Map::new();
    for def in PASS_DEFS {
        if let Some(pass) = vault.lobby.passes.get_mut(def.id) {
            let gained = levels.min(def.max_level.saturating_sub(pass.level));
            if gained > 0 {
                pass.level = (pass.level + gained).min(def.max_level);
                if pass.level >= def.max_level {
                    pass.xp = 0;
                }
                pass.tier_skips = pass.tier_skips.saturating_add(gained);
                pass.updated_at = Some(Utc::now());
            }
            passes.insert(def.id.to_string(), json!({ "level": pass.level, "gained": gained }));
        }
    }
    touch_athena(vault, "pass_levels_grant");
    json!({ "passes": passes })
}

/// Unlock premium on every pass without charging V-Bucks (free Fortnite Crew).
pub fn grant_pass_premium_all(vault: &mut AccountVault) -> Value {
    ensure_lobby_state(vault);
    let mut updated_ids = Vec::new();
    for def in PASS_DEFS {
        if let Some(pass) = vault.lobby.passes.get_mut(def.id) {
            if !pass.premium {
                pass.premium = true;
                pass.updated_at = Some(Utc::now());
                updated_ids.push(def.id);
            }
        }
    }
    touch_athena(vault, "pass_premium_grant");
    json!({ "premium": true, "newlyUnlocked": updated_ids })
}

pub fn skip_pass_tier(vault: &mut AccountVault, pass_id: &str, count: u32) -> Result<Value, String> {
    ensure_lobby_state(vault);
    let def = pass_def(pass_id).ok_or_else(|| format!("Unknown pass: {pass_id}"))?;
    let count = count.clamp(1, def.max_level);
    let current = vault.lobby.passes.get(def.id).map(|p| p.level).unwrap_or(1);
    if current >= def.max_level {
        return Err(format!("{} is already at max level {}.", def.name, def.max_level));
    }
    let actual = count.min(def.max_level - current);
    let cost = TIER_SKIP_COST_VBUCKS * i64::from(actual);
    if vault.progression_mode != ProgressionMode::UnlockAll {
        if vault.vbucks < cost {
            return Err(format!(
                "Insufficient V-Bucks: {actual} tier skip(s) cost {cost}."
            ));
        }
        vault.vbucks -= cost;
        if let Some(cc) = vault.profiles.get_mut("common_core") {
            if let Some(mtx) = cc.items.get_mut("Currency:MtxPurchased") {
                mtx.quantity = vault.vbucks;
            }
            cc.rvn += 1;
            cc.command_revision += 1;
            cc.updated = Utc::now();
        }
    }
    let mut new_level = current;
    if let Some(pass) = vault.lobby.passes.get_mut(def.id) {
        pass.level = (pass.level + actual).min(def.max_level);
        pass.xp = 0;
        pass.tier_skips = pass.tier_skips.saturating_add(actual);
        pass.updated_at = Some(Utc::now());
        new_level = pass.level;
    }
    touch_athena(vault, "pass_skip");
    Ok(json!({
        "passId": def.id,
        "level": new_level,
        "skipped": actual,
        "cost": if vault.progression_mode == ProgressionMode::UnlockAll { 0 } else { cost },
        "vbucks": vault.vbucks,
    }))
}

pub fn claim_collected_rewards(vault: &mut AccountVault) -> Result<Value, String> {
    ensure_lobby_state(vault);
    let mut claimed = Vec::new();
    let defs: Vec<&PassDef> = PASS_DEFS.iter().collect();
    let progress: Vec<(String, u32)> = defs
        .iter()
        .map(|d| {
            (
                d.id.to_string(),
                vault.lobby.passes.get(d.id).map(|p| p.level).unwrap_or(1),
            )
        })
        .collect();
    let mut total_stars = 0u32;
    let mut total_xp = 0u64;
    for (pass_id, level) in progress {
        let Some(def) = pass_def(&pass_id) else { continue };
        for reward in pass_rewards(def) {
            if reward.tier > level {
                break;
            }
            let already = vault
                .lobby
                .passes
                .get(&pass_id)
                .is_some_and(|p| p.is_claimed(reward.tier));
            if already {
                continue;
            }
            let premium = vault.lobby.passes.get(&pass_id).is_some_and(|p| p.premium);
            if reward.premium_cosmetic && !premium {
                continue;
            }
            if let Ok(outcome) = claim_pass_tier(vault, &pass_id, reward.tier) {
                total_stars += outcome.battle_stars;
                total_xp += outcome.xp;
                claimed.push(json!({
                    "passId": outcome.pass_id,
                    "tier": outcome.tier,
                    "title": outcome.title,
                    "battleStars": outcome.battle_stars,
                    "xp": outcome.xp,
                }));
            }
            if claimed.len() >= 100 {
                break;
            }
        }
    }
    Ok(json!({
        "claimedCount": claimed.len(),
        "claimed": claimed,
        "battleStars": total_stars,
        "xp": total_xp,
        "totalBattleStars": vault.battle_stars,
    }))
}

pub fn passes_payload(vault: &AccountVault) -> Value {
    let mut passes = Vec::new();
    for def in PASS_DEFS {
        let state = vault.lobby.passes.get(def.id).cloned().unwrap_or_default();
        let rewards = rewards_payload(def);
        passes.push(json!({
            "id": def.id,
            "name": def.name,
            "level": state.level,
            "maxLevel": def.max_level,
            "xp": state.xp,
            "xpPerLevel": PASS_XP_PER_LEVEL,
            "premium": state.premium,
            "premiumCost": def.premium_cost,
            "annualPass": false,
            "tierSkipCost": TIER_SKIP_COST_VBUCKS,
            "claimedTiers": state.claimed_tiers,
            "tierSkips": state.tier_skips,
            "rewards": rewards,
        }));
    }
    json!({
        "ok": true,
        "accountId": vault.account_id,
        "battleStars": vault.battle_stars,
        "xp": vault.xp,
        "accountLevel": vault.battle_pass_level,
        "passes": passes,
    })
}

pub fn discover_sprite(
    vault: &mut AccountVault,
    sprite_id: &str,
    variant: Option<&str>,
) -> Result<Value, String> {
    ensure_lobby_state(vault);
    let clean = sprite_id.trim().to_ascii_lowercase();
    let def = SPRITE_ROSTER
        .iter()
        .find(|s| s.id == clean)
        .ok_or_else(|| format!("Unknown Sprite: {sprite_id}"))?;
    let chosen_variant = match variant.map(str::trim).filter(|v| !v.is_empty()) {
        Some(v) => def
            .variants
            .iter()
            .find(|candidate| candidate.eq_ignore_ascii_case(v))
            .map(|v| v.to_string())
            .ok_or_else(|| format!("Variant '{v}' is not valid for {}.", def.name))?,
        None => def.variants[0].to_string(),
    };
    let entry = vault
        .lobby
        .spritedeck
        .sprites
        .entry(def.id.to_string())
        .or_insert_with(|| SpriteDeckEntry {
            id: def.id.to_string(),
            element: def.element.to_string(),
            discovered: false,
            variant: String::new(),
            mastery: "uncollected".to_string(),
            eliminations: 0,
        });
    let was_discovered = entry.discovered;
    entry.discovered = true;
    entry.variant = chosen_variant.clone();
    entry.element = def.element.to_string();
    if entry.mastery == "uncollected" || entry.mastery.is_empty() {
        entry.mastery = "collected".to_string();
    }
    let mastery_now = entry.mastery.clone();
    vault.lobby.spritedeck.updated_at = Some(Utc::now());
    if !was_discovered {
        if let Some(quest) = vault
            .quests
            .iter_mut()
            .find(|q| q.quest_id == "Quest_Kickstart_SpriteDeck_v44" && !q.completed)
        {
            quest.current = (quest.current + 1).min(quest.target);
            if quest.current >= quest.target {
                quest.completed = true;
            }
        }
    }
    touch_athena(vault, "sprite_discover");
    Ok(json!({
        "sprite": {
            "id": def.id,
            "name": def.name,
            "element": def.element,
            "variant": chosen_variant,
            "variants": def.variants,
            "mastery": mastery_now,
            "discovered": true,
        },
        "newlyDiscovered": !was_discovered,
    }))
}

pub fn set_sprite_mastery(
    vault: &mut AccountVault,
    sprite_id: &str,
    mastery: &str,
) -> Result<Value, String> {
    ensure_lobby_state(vault);
    let clean = sprite_id.trim().to_ascii_lowercase();
    let def = SPRITE_ROSTER
        .iter()
        .find(|s| s.id == clean)
        .ok_or_else(|| format!("Unknown Sprite: {sprite_id}"))?;
    let mastery_clean = mastery.trim().to_ascii_lowercase();
    if !matches!(mastery_clean.as_str(), "uncollected" | "collected" | "fully_mastered") {
        return Err("mastery must be uncollected, collected or fully_mastered.".to_string());
    }
    let entry = vault
        .lobby
        .spritedeck
        .sprites
        .get_mut(def.id)
        .ok_or_else(|| format!("Sprite state missing for {}", def.id))?;
    entry.mastery = mastery_clean.clone();
    if mastery_clean == "fully_mastered" {
        entry.discovered = true;
        if entry.variant.is_empty() {
            entry.variant = def.variants[0].to_string();
        }
    }
    let discovered = entry.discovered;
    vault.lobby.spritedeck.updated_at = Some(Utc::now());
    touch_athena(vault, "sprite_mastery");
    Ok(json!({ "spriteId": def.id, "mastery": mastery_clean, "discovered": discovered }))
}

pub fn record_infinite_eliminations(vault: &mut AccountVault, count: u32) -> Value {
    ensure_lobby_state(vault);
    let total = vault
        .lobby
        .spritedeck
        .infinite_eliminations
        .saturating_add(count.min(10_000));
    vault.lobby.spritedeck.infinite_eliminations = total;
    let mut newly = Vec::new();
    for milestone in INFINITE_MILESTONES {
        if total >= *milestone && !vault.lobby.spritedeck.milestones_claimed.contains(milestone) {
            vault.lobby.spritedeck.milestones_claimed.push(*milestone);
            newly.push(*milestone);
        }
    }
    vault.lobby.spritedeck.milestones_claimed.sort_unstable();
    let stars = MILESTONE_STAR_REWARD.saturating_mul(newly.len() as u32);
    vault.battle_stars = vault.battle_stars.saturating_add(stars);
    vault
        .lobby
        .spritedeck
        .sprites
        .get_mut("sprite_fin")
        .map(|fin| {
            fin.eliminations = fin.eliminations.saturating_add(count);
        });
    vault.lobby.spritedeck.updated_at = Some(Utc::now());
    touch_athena(vault, "infinite_eliminations");
    json!({
        "infiniteEliminations": total,
        "milestonesReached": newly,
        "milestonesClaimed": vault.lobby.spritedeck.milestones_claimed,
        "battleStarsAwarded": stars,
        "battleStars": vault.battle_stars,
    })
}

pub fn spritedeck_payload(vault: &AccountVault) -> Value {
    let mut sprites = Vec::new();
    for def in SPRITE_ROSTER {
        let entry = vault.lobby.spritedeck.sprites.get(def.id).cloned().unwrap_or_default();
        sprites.push(json!({
            "id": def.id,
            "name": def.name,
            "element": def.element,
            "variants": def.variants,
            "discovered": entry.discovered,
            "variant": entry.variant,
            "mastery": if entry.mastery.is_empty() { "uncollected" } else { &entry.mastery },
            "eliminations": entry.eliminations,
        }));
    }
    let milestones: Vec<Value> = INFINITE_MILESTONES
        .iter()
        .map(|m| {
            json!({
                "eliminations": m,
                "claimed": vault.lobby.spritedeck.milestones_claimed.contains(m),
                "rewardBattleStars": MILESTONE_STAR_REWARD,
            })
        })
        .collect();
    json!({
        "ok": true,
        "sprites": sprites,
        "discoveredCount": vault.lobby.spritedeck.sprites.values().filter(|s| s.discovered).count(),
        "totalSprites": SPRITE_ROSTER.len(),
        "infiniteEliminations": vault.lobby.spritedeck.infinite_eliminations,
        "infiniteMilestones": milestones,
        "milestonesClaimed": vault.lobby.spritedeck.milestones_claimed,
        "updatedAt": vault.lobby.spritedeck.updated_at,
    })
}

pub fn quests_payload(vault: &AccountVault) -> Value {
    let quests: Vec<Value> = vault
        .quests
        .iter()
        .map(|q| {
            json!({
                "questId": q.quest_id,
                "category": q.category,
                "title": q.title,
                "current": q.current,
                "target": q.target,
                "completed": q.completed,
                "claimed": q.claimed,
                "xpReward": q.xp_reward,
                "vbucksReward": q.vbucks_reward,
            })
        })
        .collect();
    json!({
        "ok": true,
        "quests": quests,
        "activeCount": vault.quests.iter().filter(|q| !q.claimed).count(),
        "claimableCount": vault.quests.iter().filter(|q| q.completed && !q.claimed).count(),
        "spritedeck": spritedeck_payload(vault),
    })
}

pub fn claim_quest_reward(vault: &mut AccountVault, quest_id: &str) -> Result<Value, String> {
    ensure_lobby_state(vault);
    let quest = vault
        .quests
        .iter_mut()
        .find(|q| q.quest_id == quest_id)
        .ok_or_else(|| format!("Quest not found: {quest_id}"))?;
    if !quest.completed {
        return Err(format!("Quest {quest_id} is not completed yet."));
    }
    if quest.claimed {
        return Err(format!("Quest {quest_id} reward is already claimed."));
    }
    quest.claimed = true;
    let vbucks = quest.vbucks_reward;
    let xp = u64::from(quest.xp_reward);
    let title = quest.title.clone();
    vault.vbucks = (vault.vbucks + vbucks).clamp(0, MAX_WALLET_VBUCKS);
    vault.xp = vault.xp.saturating_add(xp);
    if let Some(cc) = vault.profiles.get_mut("common_core") {
        if let Some(mtx) = cc.items.get_mut("Currency:MtxPurchased") {
            mtx.quantity = vault.vbucks;
        }
        cc.rvn += 1;
        cc.command_revision += 1;
        cc.updated = Utc::now();
    }
    touch_athena(vault, "quest_claim");
    Ok(json!({
        "questId": quest_id,
        "title": title,
        "vbucksAwarded": vbucks,
        "xpAwarded": xp,
        "vbucks": vault.vbucks,
    }))
}

/// `ClientQuestLogin` / post-match quest commits: snapshot the quests tab.
pub fn client_quest_login(vault: &AccountVault) -> Value {
    quests_payload(vault)
}

pub fn placement_points(placement: u32) -> u32 {
    match placement {
        1 => 10,
        2 => 8,
        3 => 6,
        4 => 5,
        5 => 4,
        6 => 3,
        7 => 2,
        8..=25 => 1,
        _ => 0,
    }
}

pub fn comp_event(event_id: &str) -> Option<&'static CompeteEventDef> {
    let lower = event_id.trim().to_ascii_lowercase();
    COMPETE_EVENTS.iter().find(|e| {
        e.id == lower || e.name.eq_ignore_ascii_case(event_id.trim())
    })
}

pub fn compete_payload(vault: &AccountVault, account_id: &str) -> Value {
    let now = Utc::now();
    let start = now.date_naive().and_hms_opt(18, 0, 0)
        .map(|naive| chrono::DateTime::<Utc>::from_naive_utc_and_offset(naive, Utc))
        .unwrap_or(now);
    let window_start = if start < now { start + Duration::days(1) } else { start };
    let events: Vec<Value> = COMPETE_EVENTS
        .iter()
        .map(|def| {
            let mut entries: Vec<&CompeteScoreEntry> = vault
                .lobby
                .compete_scores
                .iter()
                .filter(|s| s.event_id == def.id)
                .collect();
            entries.sort_by(|a, b| b.points.cmp(&a.points).then(a.recorded_at.cmp(&b.recorded_at)));
            let leaderboard: Vec<Value> = entries
                .iter()
                .take(50)
                .enumerate()
                .map(|(idx, s)| {
                    json!({
                        "rank": idx + 1,
                        "accountId": account_id,
                        "matchId": s.match_id,
                        "placement": s.placement,
                        "eliminations": s.eliminations,
                        "points": s.points,
                        "recordedAt": s.recorded_at,
                    })
                })
                .collect();
            let my_points: u32 = entries.iter().map(|s| s.points).sum();
            json!({
                "eventId": def.id,
                "displayName": def.name,
                "description": def.description,
                "mode": def.mode,
                "rounds": def.rounds,
                "schedule": {
                    "windowStart": window_start,
                    "windowEnd": window_start + Duration::hours(3),
                    "timezone": "UTC",
                },
                "eligibility": {
                    "minAccountLevel": 1,
                    "accountLevel": vault.battle_pass_level,
                    "eligible": true,
                    "rankedRequired": def.id == "ranked_cup",
                },
                "scoringRules": [
                    { "type": "placement", "points": [10, 8, 6, 5, 4, 3, 2, 1] },
                    { "type": "eliminations", "pointsPerElimination": 1 }
                ],
                "leaderboard": leaderboard,
                "myPoints": my_points,
                "matchesPlayed": entries.len(),
            })
        })
        .collect();
    let ranked = crate::competitive::resolve_rank(vault);
    let placement = crate::competitive::resolve_placement(vault);
    json!({
        "ok": true,
        "accountId": account_id,
        "rankedDivision": ranked,
        "rankedRank": ranked,
        "rankedPlacement": placement,
        "rankedModes": crate::competitive::ranked_modes_payload(vault)["modes"],
        "arenaHype": crate::competitive::LEGACY_ARENA_HYPE,
        "arenaDivisionLabel": crate::competitive::LEGACY_ARENA_DIVISION_LABEL,
        "ranked": crate::competitive::competitive_payload(vault, account_id),
        "events": events,
        "totalPoints": vault.lobby.compete_scores.iter().map(|s| s.points).sum::<u32>(),
    })
}

pub fn submit_compete_score(
    vault: &mut AccountVault,
    event_id: &str,
    match_id: &str,
    placement: u32,
    eliminations: u32,
) -> Result<Value, String> {
    let def = comp_event(event_id).ok_or_else(|| format!("Unknown Compete event: {event_id}"))?;
    if placement == 0 || placement > 100 {
        return Err("placement must be between 1 and 100.".to_string());
    }
    if eliminations > 500 {
        return Err("eliminations must be 500 or less.".to_string());
    }
    let clean_match = match_id.trim();
    if !clean_match.is_empty()
        && vault
            .lobby
            .compete_scores
            .iter()
            .any(|s| s.event_id == def.id && s.match_id == clean_match)
    {
        return Err(format!("Match {clean_match} is already scored for {}.", def.name));
    }
    let points = placement_points(placement).saturating_add(eliminations);
    vault.lobby.compete_scores.push(CompeteScoreEntry {
        event_id: def.id.to_string(),
        match_id: clean_match.to_string(),
        placement,
        eliminations,
        points,
        recorded_at: Some(Utc::now()),
    });
    if vault.lobby.compete_scores.len() > 500 {
        let overflow = vault.lobby.compete_scores.len() - 500;
        vault.lobby.compete_scores.drain(0..overflow);
    }
    if let Some(quest) = vault
        .quests
        .iter_mut()
        .find(|q| q.quest_id == "Quest_Ranked_Cup_v44" && !q.completed)
    {
        quest.current = (quest.current + 1).min(quest.target);
        if quest.current >= quest.target {
            quest.completed = true;
        }
    }
    touch_athena(vault, "compete_score");
    Ok(json!({
        "eventId": def.id,
        "displayName": def.name,
        "matchId": clean_match,
        "placement": placement,
        "eliminations": eliminations,
        "points": points,
        "totalPoints": vault.lobby.compete_scores.iter().filter(|s| s.event_id == def.id).map(|s| s.points).sum::<u32>(),
    }))
}

pub fn career_payload(vault: &AccountVault, account_id: &str) -> Value {
    let attrs = vault
        .profiles
        .get("athena")
        .and_then(|p| p.stats.get("attributes"));
    let get_u64 = |keys: &[&str], fallback: u64| -> u64 {
        keys.iter()
            .find_map(|k| attrs.and_then(|a| a.get(*k)).and_then(|v| v.as_u64()))
            .unwrap_or(fallback)
    };
    let wins = get_u64(&["wins", "lifetime_wins"], 0);
    let eliminations = get_u64(&["eliminations"], 0);
    let matches = get_u64(&["matches_played", "matchesPlayed"], 0);
    let crowns = get_u64(&["crown_wins"], 0).max(u64::from(vault.portal_sync.victory_crowns));
    let ranked = crate::competitive::resolve_rank(vault);
    let placement = crate::competitive::resolve_placement(vault);
    let ranked_modes = crate::competitive::ranked_modes_payload(vault);
    let kd = if matches > 0 {
        (eliminations as f64) / (matches as f64)
    } else {
        0.0
    };
    let win_rate = if matches > 0 {
        (wins as f64) * 100.0 / (matches as f64)
    } else {
        0.0
    };
    json!({
        "ok": true,
        "accountId": account_id,
        "displayName": vault.display_name,
        "accountLevel": vault.battle_pass_level,
        "xp": vault.xp,
        "lifetimeWins": wins,
        "eliminations": eliminations,
        "matchesPlayed": matches,
        "kdRatio": (kd * 100.0).round() / 100.0,
        "winRatePercent": (win_rate * 10.0).round() / 10.0,
        "rankedDivision": ranked,
        "rankedRank": ranked,
        "rankedTier": ranked,
        "peakRankedRank": ranked,
        "rankedPlacement": placement,
        "rankedModes": ranked_modes["modes"],
        "rankedSeasons": crate::competitive::competitive_payload(vault, account_id)["seasons"]["ranked"],
        "arenaHype": crate::competitive::LEGACY_ARENA_HYPE,
        "peakArenaHype": crate::competitive::LEGACY_ARENA_HYPE,
        "arenaDivision": crate::competitive::LEGACY_ARENA_DIVISION,
        "arenaDivisionLabel": crate::competitive::LEGACY_ARENA_DIVISION_LABEL,
        "arenaRank": crate::competitive::LEGACY_ARENA_DIVISION_LABEL,
        "legacyArena": {
            "season": crate::competitive::LEGACY_ARENA_LAST_SEASON,
            "division": crate::competitive::LEGACY_ARENA_DIVISION,
            "divisionLabel": crate::competitive::LEGACY_ARENA_DIVISION_LABEL,
            "hype": crate::competitive::LEGACY_ARENA_HYPE,
            "championIII": true,
            "seasons": crate::competitive::competitive_payload(vault, account_id)["legacyArena"]["seasons"],
        },
        "crownWins": crowns,
        "infinite": {
            "isInfinite": vault.infinite_royale.is_infinite,
            "infiniteLevel": vault.infinite_royale.infinite_level,
        },
        "competePoints": vault.lobby.compete_scores.iter().map(|s| s.points).sum::<u32>(),
        "replayCount": vault.lobby.replays.len(),
        "replays": replays_payload(vault),
        "updatedAt": vault.updated_at,
    })
}

pub fn statsv2_payload(vault: &AccountVault, account_id: &str) -> Value {
    let career = career_payload(vault, account_id);
    json!({
        "accountId": account_id,
        "stats": {
            "accountLevel": career["accountLevel"],
            "lifetimeWins": career["lifetimeWins"],
            "eliminations": career["eliminations"],
            "matchesPlayed": career["matchesPlayed"],
            "kdRatio": career["kdRatio"],
            "winRatePercent": career["winRatePercent"],
            "rankedDivision": career["rankedDivision"],
            "rankedRank": career["rankedRank"],
            "rankedPlacement": career["rankedPlacement"],
            "peakRankedRank": career["peakRankedRank"],
            "rankedModes": career["rankedModes"],
            "rankedSeasons": career["rankedSeasons"],
            "arenaHype": career["arenaHype"],
            "arenaDivision": career["arenaDivision"],
            "arenaDivisionLabel": career["arenaDivisionLabel"],
            "arenaRank": career["arenaRank"],
            "crownWins": career["crownWins"],
            "competePoints": career["competePoints"],
        },
        "ranked": crate::competitive::competitive_payload(vault, account_id),
        "career": career,
    })
}

pub fn replays_payload(vault: &AccountVault) -> Vec<Value> {
    vault
        .lobby
        .replays
        .iter()
        .take(50)
        .map(|r| {
            json!({
                "replayId": r.replay_id,
                "matchId": r.match_id,
                "playlistId": r.playlist_id,
                "outcome": r.outcome,
                "eliminations": r.eliminations,
                "durationSeconds": r.duration_seconds,
                "recordedAt": r.recorded_at,
                "metadata": r.metadata,
            })
        })
        .collect()
}

pub fn record_replay(vault: &mut AccountVault, payload: &Value) -> Result<ReplayEntry, String> {
    let match_id = payload
        .get("match_id")
        .or_else(|| payload.get("matchId"))
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .to_string();
    if match_id.is_empty() {
        return Err("match_id is required to index a replay.".to_string());
    }
    let playlist_id = payload
        .get("playlist_id")
        .or_else(|| payload.get("playlistId"))
        .and_then(|v| v.as_str())
        .unwrap_or("Playlist_DefaultSolo")
        .trim()
        .to_string();
    let outcome = payload
        .get("outcome")
        .and_then(|v| v.as_str())
        .unwrap_or("completed")
        .trim()
        .to_ascii_lowercase();
    let outcome = match outcome.as_str() {
        "victory" | "win" => "victory",
        "eliminated" | "loss" | "defeat" => "eliminated",
        _ => "completed",
    }
    .to_string();
    let eliminations = payload
        .get("eliminations")
        .and_then(|v| v.as_u64())
        .unwrap_or(0)
        .min(500) as u32;
    let duration_seconds = payload
        .get("duration_seconds")
        .or_else(|| payload.get("durationSeconds"))
        .and_then(|v| v.as_u64())
        .unwrap_or(0)
        .min(86_400) as u32;
    let metadata = payload.get("metadata").cloned().unwrap_or(Value::Null);
    if serde_json::to_string(&metadata).map(|s| s.len()).unwrap_or(usize::MAX) > 16_384 {
        return Err("Replay metadata is limited to 16 KB.".to_string());
    }
    let entry = ReplayEntry {
        replay_id: format!("replay_{}", Uuid::new_v4().simple()),
        match_id: match_id.clone(),
        playlist_id,
        outcome,
        eliminations,
        duration_seconds,
        recorded_at: Some(Utc::now()),
        metadata,
    };
    vault.lobby.replays.retain(|r| r.match_id != match_id);
    vault.lobby.replays.insert(0, entry.clone());
    if vault.lobby.replays.len() > 50 {
        vault.lobby.replays.truncate(50);
    }
    touch_athena(vault, "replay_index");
    Ok(entry)
}

pub fn leaderboards_payload(vault: &AccountVault, account_id: &str) -> Value {
    let career = career_payload(vault, account_id);
    let mut compete: Vec<&CompeteScoreEntry> = vault.lobby.compete_scores.iter().collect();
    compete.sort_by(|a, b| b.points.cmp(&a.points));
    let entries: Vec<Value> = compete
        .iter()
        .take(25)
        .enumerate()
        .map(|(idx, s)| {
            json!({
                "rank": idx + 1,
                "accountId": account_id,
                "eventId": s.event_id,
                "points": s.points,
                "placement": s.placement,
                "eliminations": s.eliminations,
            })
        })
        .collect();
    json!({
        "ok": true,
        "accountId": account_id,
        "leaderboard": arcs(entries),
        "ranked": crate::competitive::competitive_payload(vault, account_id),
        "career": {
            "lifetimeWins": career["lifetimeWins"],
            "eliminations": career["eliminations"],
            "kdRatio": career["kdRatio"],
            "rankedDivision": career["rankedDivision"],
            "rankedPlacement": career["rankedPlacement"],
            "arenaHype": career["arenaHype"],
            "arenaDivision": career["arenaDivision"],
            "arenaDivisionLabel": career["arenaDivisionLabel"],
        }
    })
}

fn arcs(entries: Vec<Value>) -> Value {
    json!({
        "entries": entries,
        "total": entries.len(),
    })
}

pub fn toggle_favorite(vault: &mut AccountVault, mnemonic: &str) -> Result<Value, String> {
    let clean = mnemonic.trim();
    if clean.is_empty() || clean.len() > 96 {
        return Err("favorite mnemonic is invalid.".to_string());
    }
    let key = clean.to_ascii_lowercase();
    let already = vault.lobby.favorites.iter().any(|f| f.eq_ignore_ascii_case(&key));
    if already {
        vault.lobby.favorites.retain(|f| !f.eq_ignore_ascii_case(&key));
    } else {
        vault.lobby.favorites.push(key.clone());
        if vault.lobby.favorites.len() > 200 {
            vault.lobby.favorites.remove(0);
        }
    }
    vault.updated_at = Utc::now();
    Ok(json!({
        "mnemonic": key,
        "isFavorite": !already,
        "favorites": vault.lobby.favorites,
    }))
}

#[allow(dead_code)]
pub fn record_recently_played(
    vault: &mut AccountVault,
    mnemonic: &str,
    title: &str,
    playlist_id: &str,
) -> Value {
    let clean = mnemonic.trim();
    if clean.is_empty() {
        return json!({ "ok": false, "error": "mnemonic is required." });
    }
    let key = clean.to_ascii_lowercase();
    vault.lobby.recently_played.retain(|r| !r.mnemonic.eq_ignore_ascii_case(&key));
    vault.lobby.recently_played.insert(
        0,
        RecentlyPlayedEntry {
            mnemonic: key.clone(),
            title: title.trim().chars().take(80).collect(),
            playlist_id: playlist_id.trim().chars().take(80).collect(),
            played_at: Utc::now(),
        },
    );
    if vault.lobby.recently_played.len() > 30 {
        vault.lobby.recently_played.truncate(30);
    }
    vault.updated_at = Utc::now();
    json!({ "ok": true, "mnemonic": key, "recentlyPlayed": recently_played_payload(vault) })
}

pub fn recently_played_payload(vault: &AccountVault) -> Vec<Value> {
    vault
        .lobby
        .recently_played
        .iter()
        .map(|r| {
            json!({
                "mnemonic": r.mnemonic,
                "title": r.title,
                "playlistId": r.playlist_id,
                "playedAt": r.played_at,
            })
        })
        .collect()
}

pub fn favorites_payload(vault: &AccountVault, account_id: &str) -> Value {
    json!({
        "accountId": account_id,
        "results": vault.lobby.favorites,
        "recentlyPlayed": recently_played_payload(vault),
    })
}

/// Playlist entries for the "By Epic" Discover row.
const BY_EPIC_MODES: &[(&str, &str, &str)] = &[
    ("Playlist_DefaultSolo", "Barrier Bay Battle Royale — Solo", "Battle Royale"),
    ("Playlist_DefaultDuo", "Barrier Bay Battle Royale — Duos", "Battle Royale"),
    ("Playlist_DefaultTrio", "Barrier Bay Battle Royale — Trios", "Battle Royale"),
    ("Playlist_DefaultSquad", "Barrier Bay Battle Royale — Squads", "Battle Royale"),
    ("Playlist_NoBuildBR_Solo", "Barrier Bay Zero Build — Solo", "Zero Build"),
    ("Playlist_NoBuildBR_Squad", "Barrier Bay Zero Build — Squads", "Zero Build"),
    ("Playlist_NoBuildBR_Duo", "First-Person Zero Build LTM", "Zero Build"),
    ("Playlist_InfiniteRoyale", "Infinite Royale", "Infinite Royale"),
    ("Playlist_BlastBerry_Solo", "Fortnite Reload — Solo", "Reload"),
    ("Playlist_Reload_Duo", "Fortnite Reload — Duos", "Reload"),
    ("Playlist_BlastBerry_Squads", "Fortnite Reload — Squads", "Reload"),
    ("Playlist_OG_Solo", "Fortnite OG — Solo", "Fortnite OG"),
    ("Playlist_OG_Duo", "Fortnite OG — Duos", "Fortnite OG"),
    ("Playlist_OG_Squad", "Fortnite OG — Squads", "Fortnite OG"),
    ("Playlist_ShowdownAlt_Solo", "Arenas — Solo", "Arenas"),
    ("Playlist_Campaign_TwinePeaks", "Save the World", "Save the World"),
    ("Playlist_LEGO_Odyssey", "LEGO Fortnite Odyssey", "LEGO Fortnite"),
    ("Playlist_LEGO_BrickLife", "LEGO Fortnite Brick Life", "LEGO Fortnite"),
    ("Playlist_FestivalMainStage", "Fortnite Festival — Main Stage", "Fortnite Festival"),
    ("Playlist_FestivalJamStage", "Fortnite Festival — Jam Stage", "Fortnite Festival"),
    ("Playlist_Papaya", "Party Royale", "Party Royale"),
];

const VAULTED_ORIGINALS: &[(&str, &str, &str)] = &[
    ("Playlist_Ballistic", "Ballistic (5v5)", "Vaulted Original"),
    ("Playlist_DelMar", "Rocket Racing", "Vaulted Original"),
    ("Playlist_PilgrimBattle", "Festival Battle Stage", "Vaulted Original"),
];

fn discover_item(mnemonic: &str, title: &str, subtitle: &str, extra: Value) -> Value {
    let mut obj = json!({
        "mnemonic": mnemonic,
        "linkCode": mnemonic,
        "title": title,
        "subtitle": subtitle,
        "description": subtitle,
        "playlist": mnemonic,
        "isVaulted": false,
    });
    if let (Some(map), Some(extra_map)) = (obj.as_object_mut(), extra.as_object()) {
        for (k, v) in extra_map {
            map.insert(k.clone(), v.clone());
        }
    }
    obj
}

/// Home screen rows for the Play & Discover tab.
pub fn discovery_rows(era_id: &str, islands: &[CreativeIslandSlot], vault: &AccountVault) -> Value {
    let by_epic: Vec<Value> = BY_EPIC_MODES
        .iter()
        .map(|(mnemonic, title, subtitle)| {
            discover_item(
                mnemonic,
                title,
                subtitle,
                json!({ "section": "By Epic", "image": format!("https://fortnite-api.com/images/playlist/{mnemonic}.png") }),
            )
        })
        .collect();
    let vaulted: Vec<Value> = VAULTED_ORIGINALS
        .iter()
        .map(|(mnemonic, title, subtitle)| {
            discover_item(
                mnemonic,
                title,
                subtitle,
                json!({ "section": "Vaulted Originals", "isVaulted": true, "vaultedOrigin": true }),
            )
        })
        .collect();
    let custom: Vec<Value> = islands
        .iter()
        .filter(|s| !s.deleted && s.published)
        .map(|s| {
            let arena = is_arena_island(s);
            discover_item(
                &s.island_code,
                &s.title,
                &s.description,
                json!({
                    "section": "Custom Islands",
                    "creatorName": s.creatorNameFallback(),
                    "minBuild": s.min_build,
                    "maxBuild": s.max_build,
                    "islandCode": s.island_code,
                    "arena1v1": arena,
                    "arena": if arena { Some(arena_settings_for_island(s)) } else { None },
                    "updatedAt": s.updated_at,
                }),
            )
        })
        .collect();

    json!({
        "ok": true,
        "era": era_id,
        "discoveryRows": [
            { "rowId": "by_epic", "title": "By Epic", "items": by_epic },
            { "rowId": "vaulted_originals", "title": "Vaulted Originals", "items": vaulted },
            { "rowId": "custom_islands", "title": "Custom Islands", "items": custom },
        ],
        "favorites": vault.lobby.favorites,
    })
}

trait IslandOwnerFallback {
    #[allow(non_snake_case)]
    fn creatorNameFallback(&self) -> String;
}

impl IslandOwnerFallback for CreativeIslandSlot {
    fn creatorNameFallback(&self) -> String {
        "Project R Creator".to_string()
    }
}

pub fn is_arena_island(slot: &CreativeIslandSlot) -> bool {
    let settings = &slot.settings_json;
    if settings.get("arena_1v1").and_then(|v| v.as_bool()).unwrap_or(false)
        || settings.get("arena1v1").and_then(|v| v.as_bool()).unwrap_or(false)
    {
        return true;
    }
    let title = slot.title.to_ascii_lowercase();
    let desc = slot.description.to_ascii_lowercase();
    title.contains("1v1") || title.contains("1 v 1") || desc.contains("1v1 arena")
}

/// Normalize the 1v1 arena settings stored in `settings_json`.
pub fn arena_settings_for_island(slot: &CreativeIslandSlot) -> Value {
    let base = default_arena_settings();
    let Some(obj) = slot.settings_json.as_object() else {
        return base;
    };
    let mut merged = base.as_object().cloned().unwrap_or_default();
    for key in [
        "arena_1v1",
        "autoResetSeconds",
        "buildReset",
        "resetOnElimination",
        "unlimitedMats",
        "unlimitedAmmo",
        "loadout",
        "loadouts",
    ] {
        if let Some(value) = obj.get(key) {
            merged.insert(key.to_string(), value.clone());
        }
    }
    let seconds = merged
        .get("autoResetSeconds")
        .and_then(|v| v.as_u64())
        .unwrap_or(30)
        .min(600);
    merged.insert("autoResetSeconds".to_string(), json!(seconds));
    Value::Object(merged)
}

/// Merge arena settings from a save request into an island slot.
pub fn apply_arena_settings(slot: &mut CreativeIslandSlot, arena: &Value) -> bool {
    let Some(arena_obj) = arena.as_object() else {
        return false;
    };
    let Some(settings_obj) = slot.settings_json.as_object_mut() else {
        slot.settings_json = json!({});
        return apply_arena_settings(slot, arena);
    };
    let mut changed = false;
    for key in [
        "arena_1v1",
        "autoResetSeconds",
        "buildReset",
        "resetOnElimination",
        "unlimitedMats",
        "unlimitedAmmo",
        "loadout",
        "loadouts",
    ] {
        if let Some(value) = arena_obj.get(key) {
            if settings_obj.get(key) != Some(value) {
                settings_obj.insert(key.to_string(), value.clone());
                changed = true;
            }
        }
    }
    if arena_obj.get("arena_1v1").is_none() && arena_obj.get("autoResetSeconds").is_some() {
        settings_obj.insert("arena_1v1".to_string(), json!(true));
        changed = true;
    }
    changed
}

pub fn lego_payload(vault: &AccountVault) -> Value {
    json!({ "ok": true, "lego": vault.lobby.lego })
}

pub fn save_lego_world(vault: &mut AccountVault, world: &str, payload: &Value) -> Result<Value, String> {
    ensure_lobby_state(vault);
    let key = match world.trim().to_ascii_lowercase().as_str() {
        "odyssey" | "lego_odyssey" | "lego fortnite odyssey" => "odyssey",
        "brick_life" | "bricklife" | "brick life" | "brick bay" => "brick_life",
        other => return Err(format!("Unknown LEGO world '{other}'. Use odyssey or brick_life.")),
    };
    let state_value = payload.get("state").unwrap_or(payload);
    let Some(state_obj) = state_value.as_object() else {
        return Err("LEGO world state must be a JSON object.".to_string());
    };
    if serde_json::to_string(state_obj).map(|s| s.len()).unwrap_or(usize::MAX) > 262_144 {
        return Err("LEGO world state is limited to 256 KB.".to_string());
    }
    let mut world_obj = state_obj.clone();
    world_obj.insert("lastSavedAt".to_string(), json!(Utc::now()));
    let root = vault
        .lobby
        .lego
        .as_object_mut()
        .ok_or_else(|| "LEGO state container is invalid.".to_string())?;
    root.insert(key.to_string(), Value::Object(world_obj));
    vault.updated_at = Utc::now();
    touch_athena(vault, "lego_save");
    Ok(json!({ "ok": true, "world": key, "lego": vault.lobby.lego }))
}

pub fn festival_payload(vault: &AccountVault) -> Value {
    json!({ "ok": true, "festival": vault.lobby.festival })
}

pub fn submit_festival_score(vault: &mut AccountVault, payload: &Value) -> Result<Value, String> {
    ensure_lobby_state(vault);
    let song_id = payload
        .get("song_id")
        .or_else(|| payload.get("songId"))
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim();
    if song_id.is_empty() || song_id.len() > 96 {
        return Err("song_id is required (max 96 characters).".to_string());
    }
    let score = payload.get("score").and_then(|v| v.as_u64()).unwrap_or(0).min(10_000_000);
    let accuracy = payload.get("accuracy").and_then(|v| v.as_f64()).unwrap_or(0.0).clamp(0.0, 100.0);
    let stars = payload.get("stars").and_then(|v| v.as_u64()).unwrap_or(0).min(5) as u32;
    let stage = match payload
        .get("stage")
        .and_then(|v| v.as_str())
        .unwrap_or("main_stage")
        .trim()
        .to_ascii_lowercase()
        .as_str()
    {
        "jam_stage" | "jam" => "jam_stage",
        "battle_stage" | "pilgrim" => "battle_stage",
        _ => "main_stage",
    };
    let instruments: Vec<String> = payload
        .get("instruments")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|v| v.as_str())
                .map(|s| s.trim().to_ascii_lowercase())
                .filter(|s| matches!(s.as_str(), "guitar" | "bass" | "drums" | "mic" | "keytar" | "vocals"))
                .take(6)
                .collect()
        })
        .unwrap_or_default();

    let root = vault
        .lobby
        .festival
        .as_object_mut()
        .ok_or_else(|| "Festival state container is invalid.".to_string())?;
    let songs = root
        .entry("songs".to_string())
        .or_insert_with(|| json!({}))
        .as_object_mut()
        .ok_or_else(|| "Festival songs container is invalid.".to_string())?;
    let previous_best = songs
        .get(song_id)
        .and_then(|s| s.get("bestScore"))
        .and_then(|v| v.as_u64())
        .unwrap_or(0);
    let new_best = previous_best.max(score);
    let prior_plays = songs
        .get(song_id)
        .and_then(|s| s.get("plays"))
        .and_then(|v| v.as_u64())
        .unwrap_or(0);
    songs.insert(
        song_id.to_string(),
        json!({
            "songId": song_id,
            "bestScore": new_best,
            "bestAccuracy": accuracy,
            "stars": stars,
            "stage": stage,
            "instruments": instruments,
            "plays": prior_plays + 1,
            "lastPlayedAt": Utc::now(),
        }),
    );
    let top = if stage == "jam_stage" {
        "jam_stage_mixes"
    } else {
        "main_stage_plays"
    };
    let prior_top = root.get(top).and_then(|v| v.as_u64()).unwrap_or(0);
    root.insert(top.to_string(), json!(prior_top + 1));
    let prior_best = root.get("main_stage_best_score").and_then(|v| v.as_u64()).unwrap_or(0);
    if stage != "jam_stage" {
        root.insert("main_stage_best_score".to_string(), json!(prior_best.max(score)));
    }
    root.insert("lastPlayedAt".to_string(), json!(Utc::now()));
    vault.updated_at = Utc::now();
    touch_athena(vault, "festival_score");
    Ok(json!({
        "ok": true,
        "songId": song_id,
        "score": score,
        "newBest": score > previous_best,
        "bestScore": new_best,
        "stage": stage,
        "festival": vault.lobby.festival,
    }))
}

/// Write the active 1v1 arena settings for the gameserver (same working folder).
pub fn write_arena_settings_file(settings: &Value) -> bool {
    let path = std::path::Path::new("ProjectR_Data/arena_1v1_settings.json");
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let Ok(text) = serde_json::to_string_pretty(settings) else {
        return false;
    };
    std::fs::write(path, text).is_ok()
}

pub fn arena_payload(settings: &Value) -> Value {
    json!({
        "ok": true,
        "arena": settings,
        "buildReset": settings.get("buildReset").and_then(|v| v.as_bool()).unwrap_or(true),
        "autoResetSeconds": settings.get("autoResetSeconds").and_then(|v| v.as_u64()).unwrap_or(30),
        "unlimitedMats": settings.get("unlimitedMats").and_then(|v| v.as_bool()).unwrap_or(false),
        "unlimitedAmmo": settings.get("unlimitedAmmo").and_then(|v| v.as_bool()).unwrap_or(false),
        "loadout": settings.get("loadout").and_then(|v| v.as_str()).unwrap_or("1v1_shotgun"),
    })
}

/// Overview payload for the 8 lobby tabs.
pub fn lobby_overview(vault: &AccountVault, account_id: &str) -> Value {
    json!({
        "ok": true,
        "accountId": account_id,
        "tabs": [
            { "id": "play", "title": "Play & Discover" },
            { "id": "library", "title": "Search & Library" },
            { "id": "passes", "title": "Passes", "summary": passes_payload(vault) },
            { "id": "quests", "title": "Quests & SpriteDeck", "summary": quests_payload(vault) },
            { "id": "compete", "title": "Compete", "summary": compete_payload(vault, account_id) },
            { "id": "career", "title": "Career", "summary": career_payload(vault, account_id) },
            { "id": "lego", "title": "LEGO Fortnite", "summary": lego_payload(vault) },
            { "id": "festival", "title": "Fortnite Festival", "summary": festival_payload(vault) },
        ],
        "library": favorites_payload(vault, account_id),
        "arena": arena_payload(&vault.lobby.arena),
        "competitive": crate::competitive::competitive_payload(vault, account_id),
        "ranked": crate::competitive::competitive_payload(vault, account_id),
        "rankedBadges": crate::competitive::ranked_modes_payload(vault)["modes"],
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn test_vault(mode: ProgressionMode) -> AccountVault {
        crate::catalog::build_default_vault("ProjectR_OfflineUser", "mcarmiela", mode, 13_500, 3)
    }

    #[test]
    fn four_passes_track_xp_and_claims() {
        let mut vault = test_vault(ProgressionMode::Progression);
        let result = apply_match_xp(&mut vault, "Playlist_DefaultSolo", 160_000);
        assert_eq!(vault.lobby.passes.infinite.level, 3);
        assert_eq!(vault.lobby.passes.og.level, 2);
        assert_eq!(result["passes"]["infinite"]["levelUps"], json!(2));
        let claim = claim_pass_tier(&mut vault, "infinite_battle_pass", 1).unwrap();
        assert_eq!(claim.battle_stars, 5);
        assert!(claim_pass_tier(&mut vault, "infinite_battle_pass", 1).is_err());
        // Tier 20 milestone needs the premium pass.
        apply_match_xp(&mut vault, "Playlist_DefaultSolo", 19 * PASS_XP_PER_LEVEL);
        assert!(claim_pass_tier(&mut vault, "infinite_battle_pass", 20).is_err());
        buy_pass_premium(&mut vault, "infinite").unwrap();
        let claim = claim_pass_tier(&mut vault, "infinite_battle_pass", 20).unwrap();
        assert!(claim.cosmetic_unlock);
        assert!(claim.title.contains("Doomsday Thor"));
        assert_eq!(vault.vbucks, 13_500 - 950);
    }

    #[test]
    fn pass_tier_skip_costs_vbucks_and_levels_up() {
        let mut vault = test_vault(ProgressionMode::Progression);
        let before = vault.vbucks;
        let res = skip_pass_tier(&mut vault, "og_pass", 2).unwrap();
        assert_eq!(res["level"], json!(3));
        assert_eq!(vault.vbucks, before - TIER_SKIP_COST_VBUCKS * 2);
        vault.vbucks = 100_000;
        let err = skip_pass_tier(&mut vault, "og_pass", 100);
        assert!(err.is_ok());
        assert_eq!(vault.lobby.passes.og.level, 100);
        assert!(claim_pass_tier(&mut vault, "og_pass", 2).is_ok());
    }

    #[test]
    fn spritedeck_discovers_sprites_and_counts_milestones() {
        let mut vault = test_vault(ProgressionMode::Progression);
        let res = discover_sprite(&mut vault, "sprite_fin", Some("Gold")).unwrap();
        assert_eq!(res["newlyDiscovered"], json!(true));
        assert!(discover_sprite(&mut vault, "sprite_fin", Some("Nope")).is_err());
        assert!(discover_sprite(&mut vault, "sprite_unknown", None).is_err());
        let q = vault
            .quests
            .iter()
            .find(|q| q.quest_id == "Quest_Kickstart_SpriteDeck_v44")
            .unwrap();
        assert!(q.completed);
        let ms = record_infinite_eliminations(&mut vault, 12);
        assert_eq!(ms["milestonesReached"], json!([1, 10]));
        assert_eq!(ms["battleStarsAwarded"], json!(MILESTONE_STAR_REWARD * 2));
        set_sprite_mastery(&mut vault, "sprite_fin", "fully_mastered").unwrap();
        let payload = spritedeck_payload(&vault);
        assert_eq!(payload["discoveredCount"], json!(1));
        assert_eq!(payload["infiniteEliminations"], json!(12));
    }

    #[test]
    fn quests_claim_once_and_cap_wallet() {
        let mut vault = test_vault(ProgressionMode::Progression);
        vault.vbucks = 249_950;
        let quest = vault
            .quests
            .iter_mut()
            .find(|q| q.quest_id == "Quest_Daily_Elims_v31_40")
            .unwrap();
        quest.current = quest.target;
        quest.completed = true;
        let claim = claim_quest_reward(&mut vault, "Quest_Daily_Elims_v31_40").unwrap();
        assert_eq!(claim["vbucksAwarded"], json!(100));
        assert_eq!(vault.vbucks, 250_000);
        assert!(claim_quest_reward(&mut vault, "Quest_Daily_Elims_v31_40").is_err());
    }

    #[test]
    fn compete_scores_are_signed_once_and_leaderboard_sorted() {
        let mut vault = test_vault(ProgressionMode::Progression);
        let a = submit_compete_score(&mut vault, "ranked_cup", "m1", 1, 8).unwrap();
        assert_eq!(a["points"], json!(18));
        assert!(submit_compete_score(&mut vault, "ranked_cup", "m1", 2, 3).is_err());
        submit_compete_score(&mut vault, "ranked_cup", "m2", 3, 2).unwrap();
        assert!(submit_compete_score(&mut vault, "nope", "m3", 1, 1).is_err());
        let payload = compete_payload(&vault, "ProjectR_OfflineUser");
        let ranked = &payload["events"][0];
        assert_eq!(ranked["eventId"], json!("ranked_cup"));
        assert_eq!(ranked["leaderboard"][0]["points"], json!(18));
        assert_eq!(ranked["myPoints"], json!(26));
        assert_eq!(payload["events"].as_array().unwrap().len(), 3);
    }

    #[test]
    fn career_replays_and_leaderboards_are_indexed() {
        let mut vault = test_vault(ProgressionMode::Progression);
        let replay = record_replay(
            &mut vault,
            &json!({
                "match_id": "match-1",
                "playlist_id": "Playlist_DefaultSolo",
                "outcome": "victory",
                "eliminations": 12,
                "duration_seconds": 900,
                "metadata": { "seed": 7 }
            }),
        )
        .unwrap();
        assert_eq!(replay.outcome, "victory");
        record_replay(&mut vault, &json!({ "match_id": "match-1" })).unwrap();
        assert_eq!(vault.lobby.replays.len(), 1);
        assert!(record_replay(&mut vault, &json!({})).is_err());
        let v2 = statsv2_payload(&vault, "ProjectR_OfflineUser");
        assert_eq!(v2["accountId"], json!("ProjectR_OfflineUser"));
        assert_eq!(v2["stats"]["crownWins"], json!(2840));
        let lb = leaderboards_payload(&vault, "ProjectR_OfflineUser");
        assert!(lb["leaderboard"]["entries"].is_array());
    }

    #[test]
    fn library_favorites_recent_and_discovery_rows() {
        let mut vault = test_vault(ProgressionMode::Progression);
        let fav = toggle_favorite(&mut vault, "Playlist_DefaultSolo").unwrap();
        assert_eq!(fav["isFavorite"], json!(true));
        let fav2 = toggle_favorite(&mut vault, "Playlist_DefaultSolo").unwrap();
        assert_eq!(fav2["isFavorite"], json!(false));
        record_recently_played(&mut vault, "Playlist_DefaultSolo", "Solo", "Playlist_DefaultSolo");
        assert_eq!(vault.lobby.recently_played.len(), 1);
        let mut island = CreativeIslandSlot::default_for_slot("ProjectR_OfflineUser", 1, "44.10");
        island.title = "1v1 Boxfight Arena".to_string();
        island.published = true;
        apply_arena_settings(&mut island, &json!({ "arena_1v1": true, "autoResetSeconds": 15 }));
        assert!(is_arena_island(&island));
        let rows = discovery_rows("v44_10", &[island], &vault);
        let list = rows["discoveryRows"].as_array().unwrap();
        assert_eq!(list.len(), 3);
        assert_eq!(list[0]["rowId"], json!("by_epic"));
        assert!(list[0]["items"].as_array().unwrap().iter().any(|i| i["mnemonic"] == json!("Playlist_InfiniteRoyale")));
        assert_eq!(list[1]["rowId"], json!("vaulted_originals"));
        assert_eq!(list[1]["items"].as_array().unwrap().len(), 3);
        assert_eq!(list[2]["items"][0]["arena1v1"], json!(true));
        assert_eq!(list[2]["items"][0]["arena"]["autoResetSeconds"], json!(15));
    }

    #[test]
    fn lego_and_festival_state_persist_in_vault() {
        let mut vault = test_vault(ProgressionMode::Progression);
        let res = save_lego_world(&mut vault, "odyssey", &json!({ "villages": 2, "structures": 14 })).unwrap();
        assert_eq!(res["world"], json!("odyssey"));
        assert_eq!(vault.lobby.lego["odyssey"]["villages"], json!(2));
        assert!(save_lego_world(&mut vault, "nope", &json!({})).is_err());
        assert!(save_lego_world(&mut vault, "brick_life", &json!([])).is_err());
        let f1 = submit_festival_score(
            &mut vault,
            &json!({ "song_id": "sid_1", "score": 1000, "accuracy": 91.5, "stars": 4, "stage": "main_stage", "instruments": ["guitar", "drums"] }),
        )
        .unwrap();
        assert_eq!(f1["newBest"], json!(true));
        let f2 = submit_festival_score(
            &mut vault,
            &json!({ "song_id": "sid_1", "score": 800, "accuracy": 88.0, "stars": 3, "stage": "main_stage" }),
        )
        .unwrap();
        assert_eq!(f2["newBest"], json!(false));
        assert_eq!(vault.lobby.festival["main_stage_best_score"], json!(1000));
        assert_eq!(vault.lobby.festival["songs"]["sid_1"]["plays"], json!(2));
        assert!(submit_festival_score(&mut vault, &json!({})).is_err());
    }

    #[test]
    fn unlock_all_starts_with_all_four_passes_maxed() {
        let vault = test_vault(ProgressionMode::UnlockAll);
        assert_eq!(vault.lobby.passes.infinite.level, 200);
        assert!(vault.lobby.passes.festival.premium);
        let payload = passes_payload(&vault);
        assert_eq!(payload["passes"].as_array().unwrap().len(), 4);
        assert_eq!(payload["passes"][0]["maxLevel"], json!(200));
    }
}
