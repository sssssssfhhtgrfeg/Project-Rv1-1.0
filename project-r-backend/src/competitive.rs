//! Competitive, modern Ranked and legacy Arena progression.
//!
//! Modern Ranked (C4S2 / season 24 to v44.10+ / season 44) always resolves to
//! Unreal with a configurable leaderboard placement. Legacy Arena (C1S8 /
//! season 8 to C4S1 / season 23) always resolves to Champion League Division
//! III (Division 10) with 10,000+ Hype.

use chrono::Utc;
use project_r_shared::{
    AccountVault, ArenaSeasonState, CompetitiveState, McpItem, McpProfile, RankedMatchResult,
    RankedModeState, RankedSeasonState, VariantSelection,
};
use serde_json::{json, Map, Value};
use std::collections::{BTreeMap, BTreeSet};
use std::sync::OnceLock;

pub const MODERN_RANKED_FIRST_SEASON: u32 = 24;
pub const MODERN_RANKED_LAST_SEASON: u32 = 44;
pub const LEGACY_ARENA_FIRST_SEASON: u32 = 8;
pub const LEGACY_ARENA_LAST_SEASON: u32 = 23;
pub const UNREAL_RANK: &str = "Unreal";
pub const UNREAL_TIER_LEVEL: u32 = 8;
pub const LEGACY_ARENA_DIVISION: u32 = 10;
pub const LEGACY_ARENA_DIVISION_LABEL: &str = "Champion League Division III";
pub const LEGACY_ARENA_HYPE: u32 = 10_000;
pub const RANKED_MODES: [&str; 6] = [
    "Battle Royale",
    "Zero Build",
    "Reload",
    "OG",
    "Rocket Racing",
    "Ballistic",
];

#[derive(Debug, Clone, serde::Deserialize)]
struct VariantDef {
    channel: String,
    active: String,
    owned: Vec<String>,
}

#[derive(Debug, serde::Deserialize)]
struct CompetitiveData {
    #[serde(rename = "rankedTemplateIds")]
    ranked_template_ids: Vec<String>,
    #[serde(rename = "rankedVariants")]
    ranked_variants: BTreeMap<String, Vec<VariantDef>>,
    #[serde(rename = "battlePassPermanentLocks")]
    battle_pass_locks: BTreeMap<String, Vec<VariantDef>>,
    #[serde(rename = "battlePassPermanentLockTemplateIds", default)]
    battle_pass_lock_template_ids: Vec<String>,
    #[serde(rename = "shareTheLoveRemoved")]
    share_the_love_removed: Vec<String>,
    #[serde(rename = "shareTheLoveKept")]
    share_the_love_kept: String,
    #[serde(rename = "keptArenaWraps")]
    kept_arena_wraps: Vec<String>,
    #[serde(rename = "fncsChampionTemplateIds")]
    fncs_champion_template_ids: Vec<String>,
    #[serde(rename = "tournamentHoldTemplateIds", default)]
    tournament_hold_template_ids: Vec<String>,
}

fn data() -> &'static CompetitiveData {
    static DATA: OnceLock<CompetitiveData> = OnceLock::new();
    DATA.get_or_init(|| {
        serde_json::from_str(include_str!("../../data/competitive_variants.json"))
            .expect("competitive_variants.json must be valid JSON")
    })
}

fn bare_id(template_id: &str) -> String {
    template_id
        .trim()
        .rsplit(':')
        .next()
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase()
}

fn to_variant_selection(def: &VariantDef) -> VariantSelection {
    VariantSelection {
        channel: def.channel.clone(),
        active: def.active.clone(),
        owned: def.owned.clone(),
    }
}

/// Full cumulative Ranked / permanent Battle Pass style arrays for known items.
pub fn locked_competitive_variants(template_id: &str) -> Option<Vec<VariantSelection>> {
    let bare = bare_id(template_id);
    if bare.is_empty() {
        return None;
    }
    let d = data();
    d.ranked_variants
        .get(&bare)
        .or_else(|| d.battle_pass_locks.get(&bare))
        .map(|list| list.iter().map(to_variant_selection).collect())
}

pub fn ranked_base_template_ids() -> &'static [String] {
    &data().ranked_template_ids
}

pub fn fncs_champion_template_ids() -> &'static [String] {
    &data().fncs_champion_template_ids
}

pub fn is_tournament_held(template_id: &str) -> bool {
    let bare = bare_id(template_id);
    !bare.is_empty()
        && data()
            .tournament_hold_template_ids
            .iter()
            .any(|tid| bare_id(tid) == bare)
}

pub fn kept_arena_wrap_template_ids() -> &'static [String] {
    &data().kept_arena_wraps
}

pub fn share_the_love_kept_template_id() -> &'static str {
    &data().share_the_love_kept
}

pub fn is_removed_share_the_love(template_id: &str) -> bool {
    let bare = bare_id(template_id);
    data()
        .share_the_love_removed
        .iter()
        .any(|tid| bare_id(tid) == bare)
}

/// Template ids that must exist on every max-rank account profile.
pub fn forced_competitive_template_ids() -> Vec<String> {
    let mut set = BTreeSet::new();
    for tid in data().ranked_template_ids.iter() {
        set.insert(tid.clone());
    }
    for tid in data().kept_arena_wraps.iter() {
        set.insert(tid.clone());
    }
    set.insert(data().share_the_love_kept.clone());
    for tid in data().battle_pass_lock_template_ids.iter() {
        set.insert(tid.clone());
    }
    for tid in data().fncs_champion_template_ids.iter() {
        if !is_tournament_held(tid) {
            set.insert(tid.clone());
        }
    }
    set.into_iter()
        .filter(|tid| !is_tournament_held(tid))
        .collect()
}

pub fn parse_placement(raw: &str) -> Option<u32> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    let tail = if let Some(idx) = trimmed.rfind('#') {
        &trimmed[idx + 1..]
    } else if let Some(idx) = trimmed.rfind(' ') {
        &trimmed[idx + 1..]
    } else {
        trimmed
    };
    let digits: String = tail.chars().filter(|c| c.is_ascii_digit()).collect();
    if digits.is_empty() || digits.len() > 7 {
        return None;
    }
    let n = digits.parse::<u32>().ok()?;
    if n == 0 {
        None
    } else {
        Some(n.clamp(1, 1_000_000))
    }
}

pub fn unreal_rank(placement: u32) -> String {
    format!("Unreal #{}", placement.max(1))
}

pub fn resolve_placement(vault: &AccountVault) -> u32 {
    if let Some(p) = parse_placement(&vault.portal_sync.ranked_rank) {
        return p;
    }
    if vault.lobby.competitive.placement > 0 {
        return vault.lobby.competitive.placement;
    }
    1
}

pub fn resolve_rank(vault: &AccountVault) -> String {
    unreal_rank(resolve_placement(vault))
}

fn apply_state_values(state: &mut CompetitiveState, placement: u32) {
    let placement = placement.max(1);
    let rank = unreal_rank(placement);
    state.placement = placement;
    state.active_season = MODERN_RANKED_LAST_SEASON;
    state.active_arena_season = LEGACY_ARENA_LAST_SEASON;

    for season in MODERN_RANKED_FIRST_SEASON..=MODERN_RANKED_LAST_SEASON {
        let previous_mode = state
            .modern_seasons
            .get(&season.to_string())
            .map(|s| s.active_mode.clone())
            .unwrap_or_else(|| "Battle Royale".to_string());
        let active_mode = if RANKED_MODES.contains(&previous_mode.as_str()) {
            previous_mode
        } else {
            "Battle Royale".to_string()
        };
        let mut modes = BTreeMap::new();
        for mode in RANKED_MODES {
            let prev = state
                .modern_seasons
                .get(&season.to_string())
                .and_then(|s| s.modes.get(mode))
                .cloned();
            let last_result = state.last_match.as_ref().filter(|m| {
                m.season == season && m.mode == mode && m.placement == placement
            });
            let (current_rank, peak_rank) = if let Some(m) = last_result {
                (m.new_rank.clone(), m.peak_rank.clone())
            } else if let Some(prev) = prev.filter(|p| p.unreal && p.placement == placement) {
                (prev.current_rank, prev.peak_rank)
            } else {
                (rank.clone(), rank.clone())
            };
            modes.insert(
                mode.to_string(),
                RankedModeState {
                    mode: mode.to_string(),
                    current_rank,
                    peak_rank,
                    placement,
                    tier: UNREAL_TIER_LEVEL,
                    unreal: true,
                },
            );
        }
        state.modern_seasons.insert(
            season.to_string(),
            RankedSeasonState {
                season,
                season_key: format!("S{season}"),
                active_mode,
                modes,
            },
        );
    }

    for season in LEGACY_ARENA_FIRST_SEASON..=LEGACY_ARENA_LAST_SEASON {
        state.arena_seasons.insert(
            season.to_string(),
            ArenaSeasonState {
                season,
                season_key: format!("S{season}"),
                division: LEGACY_ARENA_DIVISION,
                division_label: LEGACY_ARENA_DIVISION_LABEL.to_string(),
                hype: LEGACY_ARENA_HYPE,
                champion_iii: true,
            },
        );
    }
}

pub fn default_state(placement: u32) -> CompetitiveState {
    let mut state = CompetitiveState::default();
    apply_state_values(&mut state, placement);
    state.updated_at = Some(Utc::now());
    state
}

/// Ensure the vault holds full max-rank state for all modern Ranked seasons and
/// all legacy Arena seasons. Returns true when anything changed.
pub fn ensure_competitive_state(vault: &mut AccountVault) -> bool {
    let placement = resolve_placement(vault);
    let existing = vault.lobby.competitive.clone();
    let mut expected = existing.clone();
    apply_state_values(&mut expected, placement);
    let mut last_match = existing.last_match.clone();
    if let Some(m) = last_match.as_mut() {
        let rank = unreal_rank(placement);
        if m.placement != placement || !m.unreal || m.new_rank != rank || m.peak_rank != rank {
            m.placement = placement;
            m.previous_rank = rank.clone();
            m.new_rank = rank.clone();
            m.peak_rank = rank;
            m.unreal = true;
            m.rank_up = true;
        }
    }
    expected.last_match = last_match;
    let changed = expected.placement != existing.placement
        || expected.active_season != existing.active_season
        || expected.active_arena_season != existing.active_arena_season
        || expected.modern_seasons != existing.modern_seasons
        || expected.arena_seasons != existing.arena_seasons
        || expected.last_match != existing.last_match;
    if changed {
        expected.updated_at = Some(Utc::now());
        vault.lobby.competitive = expected;
    }
    changed
}

fn mode_json(mode: &RankedModeState, season: u32) -> Value {
    json!({
        "mode": mode.mode,
        "season": season,
        "currentRank": mode.current_rank,
        "peakRank": mode.peak_rank,
        "current": mode.current_rank,
        "peak": mode.peak_rank,
        "rank": mode.peak_rank,
        "placement": mode.placement,
        "tier": mode.tier,
        "tierLabel": UNREAL_RANK,
        "unreal": mode.unreal,
    })
}

fn seasons_json(state: &CompetitiveState) -> (Value, Value) {
    let mut ranked_seasons = Map::new();
    let mut arena_seasons = Map::new();
    for season in MODERN_RANKED_FIRST_SEASON..=MODERN_RANKED_LAST_SEASON {
        let entry = state.modern_seasons.get(&season.to_string());
        let rank = entry
            .and_then(|s| s.modes.values().next())
            .map(|m| m.peak_rank.clone())
            .unwrap_or_else(|| unreal_rank(state.placement));
        let mut modes = Map::new();
        if let Some(entry) = entry {
            for mode in RANKED_MODES {
                if let Some(m) = entry.modes.get(mode) {
                    modes.insert(mode.to_string(), mode_json(m, season));
                }
            }
        }
        ranked_seasons.insert(
            season.to_string(),
            json!({
                "season": season,
                "seasonKey": format!("S{season}"),
                "currentRank": rank,
                "peakRank": rank,
                "placement": state.placement,
                "unreal": true,
                "modes": modes,
            }),
        );
    }
    for season in LEGACY_ARENA_FIRST_SEASON..=LEGACY_ARENA_LAST_SEASON {
        let entry = state.arena_seasons.get(&season.to_string());
        let hype = entry.map(|s| s.hype).unwrap_or(LEGACY_ARENA_HYPE);
        let division = entry.map(|s| s.division).unwrap_or(LEGACY_ARENA_DIVISION);
        let label = entry
            .map(|s| s.division_label.clone())
            .unwrap_or_else(|| LEGACY_ARENA_DIVISION_LABEL.to_string());
        arena_seasons.insert(
            season.to_string(),
            json!({
                "season": season,
                "seasonKey": format!("S{season}"),
                "division": division,
                "divisionLabel": label,
                "arenaRank": label,
                "hype": hype,
                "peakHype": LEGACY_ARENA_HYPE,
                "peakDivision": LEGACY_ARENA_DIVISION,
                "championIII": true,
            }),
        );
    }
    (Value::Object(ranked_seasons), Value::Object(arena_seasons))
}

pub fn competitive_attributes(vault: &AccountVault) -> Value {
    let placement = resolve_placement(vault);
    let rank = unreal_rank(placement);
    let mut state = vault.lobby.competitive.clone();
    apply_state_values(&mut state, placement);
    state.last_match = vault.lobby.competitive.last_match.clone();
    let (ranked_seasons, arena_seasons) = seasons_json(&state);

    let mut modes = Map::new();
    let active = state
        .modern_seasons
        .get(&MODERN_RANKED_LAST_SEASON.to_string());
    for mode in RANKED_MODES {
        let entry = active
            .and_then(|s| s.modes.get(mode))
            .cloned()
            .unwrap_or_else(|| RankedModeState {
                mode: mode.to_string(),
                current_rank: rank.clone(),
                peak_rank: rank.clone(),
                placement,
                tier: UNREAL_TIER_LEVEL,
                unreal: true,
            });
        modes.insert(mode.to_string(), mode_json(&entry, MODERN_RANKED_LAST_SEASON));
    }

    let last_match = state.last_match.as_ref().map(|m| {
        json!({
            "matchId": m.match_id,
            "playlistId": m.playlist_id,
            "mode": m.mode,
            "season": m.season,
            "previousRank": m.previous_rank,
            "newRank": m.new_rank,
            "peakRank": m.peak_rank,
            "rank": m.new_rank,
            "placement": m.placement,
            "rankUp": m.rank_up,
            "unreal": m.unreal,
            "recordedAt": m.recorded_at,
        })
    });

    json!({
        "ranked_rank": rank,
        "ranked_tier": rank,
        "peak_ranked_rank": rank,
        "ranked_placement": placement,
        "ranked_unreal": true,
        "ranked_active_season": MODERN_RANKED_LAST_SEASON,
        "ranked_modes": modes,
        "ranked_seasons": ranked_seasons,
        "ranked_season_count": MODERN_RANKED_LAST_SEASON - MODERN_RANKED_FIRST_SEASON + 1,
        "arena_hype": LEGACY_ARENA_HYPE,
        "peak_arena_hype": LEGACY_ARENA_HYPE,
        "arena_division": LEGACY_ARENA_DIVISION,
        "arena_division_label": LEGACY_ARENA_DIVISION_LABEL,
        "arena_rank": LEGACY_ARENA_DIVISION_LABEL,
        "arena_champion_iii": true,
        "arena_active_season": LEGACY_ARENA_LAST_SEASON,
        "arena_seasons": arena_seasons,
        "arena_season_count": LEGACY_ARENA_LAST_SEASON - LEGACY_ARENA_FIRST_SEASON + 1,
        "competitive_placement": placement,
        "competitive_sanitized": true,
        "competitive": {
            "rank": rank,
            "rankedRank": rank,
            "peakRank": rank,
            "placement": placement,
            "unreal": true,
            "arenaHype": LEGACY_ARENA_HYPE,
            "arenaDivision": LEGACY_ARENA_DIVISION,
            "arenaDivisionLabel": LEGACY_ARENA_DIVISION_LABEL,
            "arenaRank": LEGACY_ARENA_DIVISION_LABEL,
            "modernSeasons": [MODERN_RANKED_FIRST_SEASON, MODERN_RANKED_LAST_SEASON],
            "arenaSeasons": [LEGACY_ARENA_FIRST_SEASON, LEGACY_ARENA_LAST_SEASON]
        },
        "last_ranked_match": last_match,
    })
}

/// Apply a precomputed competitive attribute map to a profile.
pub fn apply_profile_attributes_value(profile: &mut McpProfile, value: &Value) -> bool {
    if !profile.stats.is_object() {
        profile.stats = json!({ "attributes": {} });
    }
    let stats = profile.stats.as_object_mut().unwrap();
    if !stats.get("attributes").is_some_and(|v| v.is_object()) {
        stats.insert("attributes".to_string(), json!({}));
    }
    let Some(attrs) = stats.get_mut("attributes").and_then(Value::as_object_mut) else {
        return false;
    };
    let mut changed = false;
    if let Some(map) = value.as_object() {
        for (key, val) in map {
            if attrs.get(key) != Some(val) {
                attrs.insert(key.clone(), val.clone());
                changed = true;
            }
        }
    }
    changed
}

/// Force the max-rank attributes onto a profile. Returns true when changed.
pub fn force_profile_attributes(profile: &mut McpProfile, vault: &AccountVault) -> bool {
    let value = competitive_attributes(vault);
    apply_profile_attributes_value(profile, &value)
}

/// Force the max-rank attributes onto a serialized profile value.
pub fn force_profile_value_attributes(profile: &mut Value, vault: &AccountVault) {
    let value = competitive_attributes(vault);
    let Some(obj) = profile.as_object_mut() else {
        return;
    };
    let stats = obj
        .entry("stats".to_string())
        .or_insert_with(|| json!({ "attributes": {} }));
    if !stats.is_object() {
        *stats = json!({ "attributes": {} });
    }
    let stats_obj = stats.as_object_mut().unwrap();
    if !stats_obj.get("attributes").is_some_and(|v| v.is_object()) {
        stats_obj.insert("attributes".to_string(), json!({}));
    }
    if let Some(attrs) = stats_obj.get_mut("attributes").and_then(Value::as_object_mut) {
        if let Some(map) = value.as_object() {
            for (key, val) in map {
                attrs.insert(key.clone(), val.clone());
            }
        }
    }
}

pub fn mode_from_playlist(playlist_id: &str) -> &'static str {
    let lower = playlist_id.trim().to_ascii_lowercase();
    if lower.contains("reload") {
        "Reload"
    } else if lower.contains("rocket") || lower.contains("racing") || lower.contains("deliver") {
        "Rocket Racing"
    } else if lower.contains("ballistic") {
        "Ballistic"
    } else if lower.contains("zerobuild")
        || lower.contains("zero_build")
        || lower.contains("no_build")
        || lower.contains("nobuild")
    {
        "Zero Build"
    } else if lower.starts_with("og_")
        || lower.contains("og_")
        || lower.contains("_og")
        || lower.contains("ogplaylist")
    {
        "OG"
    } else {
        "Battle Royale"
    }
}

fn ranked_result_payload(result: &RankedMatchResult) -> Value {
    let rank = result.new_rank.clone();
    let screen = json!({
        "type": "RankedRankUpScreen",
        "mode": result.mode,
        "season": result.season,
        "previousRank": result.previous_rank,
        "previousTier": UNREAL_RANK,
        "newRank": result.new_rank,
        "newTier": UNREAL_RANK,
        "peakRank": result.peak_rank,
        "rank": rank,
        "placement": result.placement,
        "unreal": true,
        "isMaxRank": true,
        "rankUp": true,
        "title": format!("{} - {}", result.mode, result.new_rank),
        "subtitle": "Unreal Rank Achieved",
        "background": "RankedUnreal",
    });
    json!({
        "matchId": result.match_id,
        "playlistId": result.playlist_id,
        "mode": result.mode,
        "season": result.season,
        "placement": result.placement,
        "previousRank": result.previous_rank,
        "newRank": result.new_rank,
        "peakRank": result.peak_rank,
        "rank": rank,
        "currentRank": result.new_rank,
        "unreal": true,
        "rankUp": true,
        "isMaxRank": true,
        "rankUpScreen": screen,
        "recordedAt": result.recorded_at,
    })
}

/// Record a Ranked match result, keep the account at Unreal, and return the
/// end-of-match rank-up payload. The current season state is updated in place.
pub fn record_ranked_match(
    vault: &mut AccountVault,
    playlist_id: &str,
    match_id: &str,
) -> Value {
    ensure_competitive_state(vault);
    let placement = resolve_placement(vault);
    let rank = unreal_rank(placement);
    let season = vault.lobby.competitive.active_season.max(MODERN_RANKED_LAST_SEASON);
    let mode = mode_from_playlist(playlist_id).to_string();
    let now = Utc::now();

    let mut state = vault.lobby.competitive.clone();
    apply_state_values(&mut state, placement);
    let season_entry = state
        .modern_seasons
        .entry(season.to_string())
        .or_insert_with(|| RankedSeasonState {
            season,
            season_key: format!("S{season}"),
            active_mode: mode.clone(),
            modes: BTreeMap::new(),
        });
    season_entry.active_mode = mode.clone();
    season_entry.modes.insert(
        mode.clone(),
        RankedModeState {
            mode: mode.clone(),
            current_rank: rank.clone(),
            peak_rank: rank.clone(),
            placement,
            tier: UNREAL_TIER_LEVEL,
            unreal: true,
        },
    );
    let result = RankedMatchResult {
        match_id: match_id.to_string(),
        playlist_id: if playlist_id.trim().is_empty() {
            "Playlist_DefaultSolo".to_string()
        } else {
            playlist_id.trim().to_string()
        },
        mode,
        season,
        previous_rank: rank.clone(),
        new_rank: rank.clone(),
        peak_rank: rank.clone(),
        placement,
        rank_up: true,
        unreal: true,
        recorded_at: Some(now),
    };
    state.last_match = Some(result.clone());
    state.updated_at = Some(now);
    vault.lobby.competitive = state;
    let payload = ranked_result_payload(&result);
    let attrs_value = competitive_attributes(vault);
    if let Some(athena) = vault.profiles.get_mut("athena") {
        apply_profile_attributes_value(athena, &attrs_value);
    }
    if let Some(cc) = vault.profiles.get_mut("common_core") {
        apply_profile_attributes_value(cc, &attrs_value);
    }
    payload
}

/// Compact Ranked mode badges for lobby, career, stats and profile payloads.
pub fn ranked_modes_payload(vault: &AccountVault) -> Value {
    let placement = resolve_placement(vault);
    let rank = unreal_rank(placement);
    let mut state = vault.lobby.competitive.clone();
    apply_state_values(&mut state, placement);
    state.last_match = vault.lobby.competitive.last_match.clone();
    let active = state
        .modern_seasons
        .get(&MODERN_RANKED_LAST_SEASON.to_string());
    let modes: Vec<Value> = RANKED_MODES
        .iter()
        .map(|mode| {
            let entry = active.and_then(|s| s.modes.get(*mode));
            let current = entry
                .map(|m| m.current_rank.clone())
                .unwrap_or_else(|| rank.clone());
            let peak = entry
                .map(|m| m.peak_rank.clone())
                .unwrap_or_else(|| rank.clone());
            json!({
                "mode": mode,
                "current": current,
                "peak": peak,
                "currentRank": current,
                "peakRank": peak,
                "rank": peak,
                "placement": placement,
                "unreal": true,
                "tier": UNREAL_TIER_LEVEL,
                "season": MODERN_RANKED_LAST_SEASON,
                "color": "#a855f7",
            })
        })
        .collect();
    json!({
        "placement": placement,
        "rank": rank,
        "season": MODERN_RANKED_LAST_SEASON,
        "modes": modes,
    })
}

fn mutually_exclusive_audit(vault: &AccountVault) -> Value {
    let items: Vec<&String> = vault
        .profiles
        .get("athena")
        .map(|p| p.items.values().map(|i| &i.template_id).collect())
        .unwrap_or_default();
    let bare_list: Vec<String> = items.iter().map(|t| bare_id(t)).collect();
    let arena_wraps_kept: Vec<&String> = bare_list
        .iter()
        .filter(|b| b.starts_with("wrap_") && b.contains("comp"))
        .collect();
    let share: Vec<&String> = bare_list
        .iter()
        .filter(|b| b.contains("sharethelove"))
        .collect();
    let ranked_base_present = ranked_base_template_ids()
        .iter()
        .filter(|tid| bare_list.iter().any(|b| b == &bare_id(tid)))
        .count();
    let fncs_present = fncs_champion_template_ids()
        .iter()
        .filter(|tid| bare_list.iter().any(|b| b == &bare_id(tid)))
        .count();
    let duplicate_buckets = if arena_wraps_kept.len() > 4 || share.len() > 1 {
        1
    } else {
        0
    };
    json!({
        "arenaWrapsKept": arena_wraps_kept,
        "keptArenaWrapIds": kept_arena_wrap_template_ids(),
        "shareTheLoveKept": share,
        "shareTheLoveKeptId": share_the_love_kept_template_id(),
        "duplicateMutuallyExclusiveBuckets": duplicate_buckets,
        "rankedBasePresent": ranked_base_present,
        "rankedBaseTotal": ranked_base_template_ids().len(),
        "fncsChampionPresent": fncs_present,
        "fncsChampionTotal": fncs_champion_template_ids().len(),
        "shareTheLoveRemovedCount": data().share_the_love_removed.len(),
    })
}

/// Full competitive state for `/api/projectr/ranked` and lobby/career payloads.
pub fn competitive_payload(vault: &AccountVault, account_id: &str) -> Value {
    let payload_account_id = if account_id.trim().is_empty() {
        vault.account_id.clone()
    } else {
        account_id.trim().to_string()
    };
    let placement = resolve_placement(vault);
    let rank = unreal_rank(placement);
    let mut state = vault.lobby.competitive.clone();
    apply_state_values(&mut state, placement);
    state.last_match = vault.lobby.competitive.last_match.clone();
    let (ranked_seasons, arena_seasons) = seasons_json(&state);
    let modes = ranked_modes_payload(vault);
    let arena_rank = json!({
        "season": LEGACY_ARENA_LAST_SEASON,
        "division": LEGACY_ARENA_DIVISION,
        "divisionLabel": LEGACY_ARENA_DIVISION_LABEL,
        "rank": LEGACY_ARENA_DIVISION_LABEL,
        "hype": LEGACY_ARENA_HYPE,
        "peakHype": LEGACY_ARENA_HYPE,
        "peakDivision": LEGACY_ARENA_DIVISION,
        "championIII": true,
    });
    json!({
        "ok": true,
        "accountId": payload_account_id,
        "placement": placement,
        "rank": rank,
        "rankedRank": rank,
        "rankedTier": rank,
        "peakRank": rank,
        "unreal": true,
        "activeSeason": MODERN_RANKED_LAST_SEASON,
        "modernSeasons": [MODERN_RANKED_FIRST_SEASON, MODERN_RANKED_LAST_SEASON],
        "arenaSeasons": [LEGACY_ARENA_FIRST_SEASON, LEGACY_ARENA_LAST_SEASON],
        "ranked": {
            "activeSeason": MODERN_RANKED_LAST_SEASON,
            "firstSeason": MODERN_RANKED_FIRST_SEASON,
            "lastSeason": MODERN_RANKED_LAST_SEASON,
            "rank": rank,
            "rankedRank": rank,
            "peakRank": rank,
            "placement": placement,
            "unreal": true,
            "modes": modes["modes"],
            "seasons": ranked_seasons,
        },
        "legacyArena": {
            "activeSeason": LEGACY_ARENA_LAST_SEASON,
            "firstSeason": LEGACY_ARENA_FIRST_SEASON,
            "lastSeason": LEGACY_ARENA_LAST_SEASON,
            "division": LEGACY_ARENA_DIVISION,
            "divisionLabel": LEGACY_ARENA_DIVISION_LABEL,
            "rank": LEGACY_ARENA_DIVISION_LABEL,
            "arenaRank": LEGACY_ARENA_DIVISION_LABEL,
            "hype": LEGACY_ARENA_HYPE,
            "peakHype": LEGACY_ARENA_HYPE,
            "championIII": true,
            "current": arena_rank,
            "seasons": arena_seasons,
        },
        "arena": {
            "activeSeason": LEGACY_ARENA_LAST_SEASON,
            "division": LEGACY_ARENA_DIVISION,
            "divisionLabel": LEGACY_ARENA_DIVISION_LABEL,
            "rank": LEGACY_ARENA_DIVISION_LABEL,
            "arenaRank": LEGACY_ARENA_DIVISION_LABEL,
            "hype": LEGACY_ARENA_HYPE,
            "peakHype": LEGACY_ARENA_HYPE,
            "championIII": true,
            "seasons": arena_seasons,
        },
        "modes": modes["modes"],
        "rankedBadges": modes["modes"],
        "seasons": {
            "ranked": ranked_seasons,
            "arena": arena_seasons,
        },
        "lastMatch": state.last_match.as_ref().map(ranked_result_payload),
        "lastRankUpScreen": state.last_match.as_ref().map(|m| ranked_result_payload(m)["rankUpScreen"].clone()),
        "mutuallyExclusiveAudit": mutually_exclusive_audit(vault),
        "profile": {
            "ranked_rank": rank,
            "ranked_tier": rank,
            "ranked_placement": placement,
            "peak_ranked_rank": rank,
            "arena_hype": LEGACY_ARENA_HYPE,
            "arena_division": LEGACY_ARENA_DIVISION,
            "arena_division_label": LEGACY_ARENA_DIVISION_LABEL,
            "arena_rank": LEGACY_ARENA_DIVISION_LABEL,
        },
        "updatedAt": vault.lobby.competitive.updated_at,
    })
}

/// Update the Unreal leaderboard placement from a ranked settings payload.
pub fn set_placement_from_payload(
    vault: &mut AccountVault,
    payload: &Value,
) -> Result<Value, String> {
    let placement = payload
        .get("placement")
        .or_else(|| payload.get("rankedPlacement"))
        .or_else(|| payload.get("ranked_placement"))
        .or_else(|| payload.get("unrealPlacement"))
        .or_else(|| payload.get("unreal_placement"))
        .or_else(|| payload.get("leaderboardPlacement"))
        .or_else(|| payload.get("leaderboard_placement"))
        .and_then(|v| {
            if let Some(n) = v.as_u64() {
                Some(n as u32)
            } else {
                v.as_str().and_then(parse_placement)
            }
        })
        .or_else(|| {
            payload
                .get("rankedRank")
                .or_else(|| payload.get("ranked_rank"))
                .or_else(|| payload.get("rank"))
                .and_then(Value::as_str)
                .and_then(parse_placement)
        })
        .ok_or_else(|| "placement or rankedRank (e.g. \"Unreal #1\") is required.".to_string())?;
    let placement = placement.clamp(1, 1_000_000);
    let rank = unreal_rank(placement);
    vault.portal_sync.ranked_rank = rank.clone();
    ensure_competitive_state(vault);
    let mut state = vault.lobby.competitive.clone();
    apply_state_values(&mut state, placement);
    for season in state.modern_seasons.values_mut() {
        for mode in season.modes.values_mut() {
            mode.current_rank = rank.clone();
            mode.peak_rank = rank.clone();
            mode.placement = placement;
            mode.tier = UNREAL_TIER_LEVEL;
            mode.unreal = true;
        }
    }
    if let Some(last) = state.last_match.as_mut() {
        last.previous_rank = rank.clone();
        last.new_rank = rank.clone();
        last.peak_rank = rank.clone();
        last.placement = placement;
        last.unreal = true;
        last.rank_up = true;
    }
    state.placement = placement;
    state.updated_at = Some(Utc::now());
    vault.lobby.competitive = state;
    let attrs_value = competitive_attributes(vault);
    if let Some(athena) = vault.profiles.get_mut("athena") {
        apply_profile_attributes_value(athena, &attrs_value);
        athena.rvn = athena.rvn.saturating_add(1);
        athena.command_revision = athena.command_revision.saturating_add(1);
        athena.updated = Utc::now();
    }
    if let Some(cc) = vault.profiles.get_mut("common_core") {
        apply_profile_attributes_value(cc, &attrs_value);
        cc.rvn = cc.rvn.saturating_add(1);
        cc.command_revision = cc.command_revision.saturating_add(1);
        cc.updated = Utc::now();
    }
    let mut out = competitive_payload(vault, &vault.account_id.clone());
    if let Some(obj) = out.as_object_mut() {
        obj.insert("placement".to_string(), json!(placement));
        obj.insert("rankedRank".to_string(), json!(rank));
        obj.insert("ok".to_string(), json!(true));
    }
    Ok(out)
}

/// Ensure athena holds every max-rank competitive cosmetic and its locked
/// cumulative variants. Returns true when anything changed.
pub fn ensure_competitive_items(profile: &mut McpProfile) -> bool {
    let mut changed = false;
    for tid in forced_competitive_template_ids() {
        if profile.items.contains_key(&tid) {
            continue;
        }
        let variants = locked_competitive_variants(&tid).unwrap_or_default();
        let attributes = if variants.is_empty() {
            json!({
                "item_seen": true,
                "source": "competitive_max_rank"
            })
        } else {
            json!({
                "item_seen": true,
                "source": "competitive_max_rank",
                "variants": variants
            })
        };
        profile.items.insert(
            tid.clone(),
            McpItem {
                template_id: tid,
                attributes,
                quantity: 1,
            },
        );
        changed = true;
    }
    for item in profile.items.values_mut() {
        let Some(variants) = locked_competitive_variants(&item.template_id) else {
            continue;
        };
        let locked = json!(variants);
        if item.attributes.get("variants") != Some(&locked) {
            if let Some(obj) = item.attributes.as_object_mut() {
                obj.insert("variants".to_string(), locked);
                changed = true;
            }
        }
    }
    changed
}

#[cfg(test)]
mod tests {
    use super::*;
    use project_r_shared::ProgressionMode;

    fn test_vault() -> AccountVault {
        crate::catalog::build_default_vault(
            "ProjectR_OfflineUser",
            "Tester",
            ProgressionMode::Progression,
            0,
            0,
        )
    }

    #[test]
    fn placement_parsing_and_rank_format() {
        assert_eq!(parse_placement("Unreal #1"), Some(1));
        assert_eq!(parse_placement("Unreal #0042"), Some(42));
        assert_eq!(parse_placement("  17 "), Some(17));
        assert_eq!(parse_placement("Diamond II"), None);
        assert_eq!(unreal_rank(0), "Unreal #1");
    }

    #[test]
    fn all_seasons_reach_unreal_and_champion_iii() {
        let mut vault = test_vault();
        ensure_competitive_state(&mut vault);
        let state = &vault.lobby.competitive;
        assert_eq!(state.placement, 1);
        assert_eq!(state.modern_seasons.len(), 21);
        for season in 24..=44 {
            let entry = state.modern_seasons.get(&season.to_string()).unwrap();
            assert_eq!(entry.modes.len(), 6);
            for mode in RANKED_MODES {
                let m = entry.modes.get(mode).unwrap();
                assert_eq!(m.current_rank, "Unreal #1");
                assert_eq!(m.peak_rank, "Unreal #1");
                assert!(m.unreal);
                assert_eq!(m.tier, 8);
            }
        }
        assert_eq!(state.arena_seasons.len(), 16);
        for season in 8..=23 {
            let entry = state.arena_seasons.get(&season.to_string()).unwrap();
            assert_eq!(entry.division, 10);
            assert_eq!(entry.hype, 10_000);
            assert_eq!(entry.division_label, "Champion League Division III");
            assert!(entry.champion_iii);
        }
        assert!(!ensure_competitive_state(&mut vault));
    }

    #[test]
    fn profile_attributes_and_match_rank_up_are_unreal() {
        let mut vault = test_vault();
        ensure_competitive_state(&mut vault);
        let attrs_value = competitive_attributes(&vault);
        let athena = vault.profiles.get_mut("athena").unwrap();
        apply_profile_attributes_value(athena, &attrs_value);
        let attrs = &athena.stats["attributes"];
        assert_eq!(attrs["ranked_rank"], json!("Unreal #1"));
        assert_eq!(attrs["ranked_placement"], json!(1));
        assert_eq!(attrs["arena_hype"], json!(10_000));
        assert_eq!(attrs["arena_division"], json!(10));
        assert_eq!(attrs["arena_division_label"], json!("Champion League Division III"));
        assert_eq!(attrs["ranked_modes"]["Zero Build"]["peakRank"], json!("Unreal #1"));
        assert_eq!(attrs["ranked_seasons"]["44"]["peakRank"], json!("Unreal #1"));
        assert_eq!(attrs["arena_seasons"]["23"]["hype"], json!(10_000));

        let reward = record_ranked_match(&mut vault, "Playlist_ZeroBuildSolo", "m1");
        assert_eq!(reward["mode"], json!("Zero Build"));
        assert_eq!(reward["newRank"], json!("Unreal #1"));
        assert_eq!(reward["rankUp"], json!(true));
        assert_eq!(reward["rankUpScreen"]["type"], json!("RankedRankUpScreen"));
        assert_eq!(reward["rankUpScreen"]["newRank"], json!("Unreal #1"));
    }

    #[test]
    fn placement_setting_propagates_per_mode_and_season() {
        let mut vault = test_vault();
        let out = set_placement_from_payload(&mut vault, &json!({ "placement": 7 })).unwrap();
        assert_eq!(out["placement"], json!(7));
        assert_eq!(out["rankedRank"], json!("Unreal #7"));
        assert_eq!(vault.portal_sync.ranked_rank, "Unreal #7");
        let payload = competitive_payload(&vault, "ProjectR_OfflineUser");
        assert_eq!(payload["ranked"]["modes"][0]["currentRank"], json!("Unreal #7"));
        assert_eq!(payload["ranked"]["seasons"]["24"]["peakRank"], json!("Unreal #7"));
        assert_eq!(payload["arena"]["hype"], json!(10_000));
        for mode in payload["modes"].as_array().unwrap() {
            assert_eq!(mode["currentRank"], json!("Unreal #7"));
            assert_eq!(mode["peakRank"], json!("Unreal #7"));
        }
        let reward = record_ranked_match(&mut vault, "Playlist_DefaultSolo", "m2");
        assert_eq!(reward["rank"], json!("Unreal #7"));
    }

    #[test]
    fn cumulative_ranked_and_battle_pass_variants_are_complete() {
        let phantom = locked_competitive_variants("AthenaCharacter:Character_RankedPhantom").unwrap();
        assert_eq!(phantom.len(), 1);
        assert_eq!(phantom[0].active, "Mat4");
        assert_eq!(phantom[0].owned, vec!["Mat1", "Mat2", "Mat3", "Mat4"]);
        let umbrella = locked_competitive_variants("AthenaGlider:Umbrella_RankedFaction").unwrap();
        assert_eq!(umbrella[0].owned.len(), 8);
        assert_eq!(umbrella[0].active, "Particle8");
        let tandem = locked_competitive_variants("AthenaGlider:Umbrella_RankedTandem").unwrap();
        assert_eq!(tandem[0].owned.len(), 3);
        let kymera = locked_competitive_variants(
            "AthenaCharacter:CID_A_110_Athena_Commando_M_AlienTrooper",
        )
        .unwrap();
        assert!(kymera.len() >= 8);
        let toona = locked_competitive_variants(
            "AthenaCharacter:CID_A_201_Athena_Commando_M_TeriyakiFishToon",
        )
        .unwrap();
        assert!(toona.iter().any(|v| v.channel == "Material" && v.owned.len() > 40));
        let omni = locked_competitive_variants("AthenaPickaxe:Pickaxe_ID_768_CyberArmorFemale").unwrap();
        assert!(omni.iter().any(|v| v.channel == "Mesh" && v.owned.len() == 16));
        let snap = locked_competitive_variants(
            "AthenaCharacter:CID_A_429_Athena_Commando_M_Collectable",
        )
        .unwrap();
        assert!(snap.iter().any(|v| v.channel == "Progressive" && v.owned.len() == 21));
    }
}
