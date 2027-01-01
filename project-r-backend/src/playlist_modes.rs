//! In-game mode (playlist) selection.
//!
//! The Fortnite client picks its mode in the lobby (launch link, matchmaking ticket,
//! matchmaking request or MCP party operations). Every path funnels into
//! `AccountVault::selected_playlist`. The gameserver polls
//! `GET /api/projectr/session/playlist` and configures its mode logic to match.

use serde_json::Value;

pub const DEFAULT_PLAYLIST: &str = "Playlist_DefaultSolo";

pub struct PlaylistSpec {
    pub id: &'static str,
    #[allow(dead_code)]
    pub mode: &'static str,
    pub aliases: &'static [&'static str],
}

/// Canonical playlists for Fortnite v44.10+ (active modes plus preserved retired modes).
/// Aliases are compact lowercase tokens: the raw value with or without `playlist_`,
/// separators removed.
pub const PLAYLISTS: &[PlaylistSpec] = &[
    PlaylistSpec { id: "Playlist_DefaultSolo", mode: "battle_royale", aliases: &["solo", "br", "brsolo", "battleroyale", "battle royale", "defaultsolo", "classic"] },
    PlaylistSpec { id: "Playlist_InfiniteRoyale", mode: "battle_royale", aliases: &["infinite", "infiniteroyale", "infinite royale"] },
    PlaylistSpec { id: "Playlist_DefaultDuo", mode: "battle_royale", aliases: &["duo", "duos", "brduo", "defaultduo"] },
    PlaylistSpec { id: "Playlist_DefaultTrio", mode: "battle_royale", aliases: &["trio", "trios", "brtrio"] },
    PlaylistSpec { id: "Playlist_DefaultSquad", mode: "battle_royale", aliases: &["squad", "squads", "brsquad", "defaultsquad"] },
    PlaylistSpec { id: "Playlist_NoBuildBR_Solo", mode: "zero_build", aliases: &["zerobuild", "zerobuildsolo", "zb", "zbsolo", "nobuild", "nobuildsolo", "firstperson", "firstpersonzerobuild"] },
    PlaylistSpec { id: "Playlist_NoBuildBR_Duo", mode: "zero_build", aliases: &["zerobuildduo", "zbduo", "nobuildduo"] },
    PlaylistSpec { id: "Playlist_NoBuildBR_Trio", mode: "zero_build", aliases: &["zerobuildtrio", "zbtrio", "nobuildtrio"] },
    PlaylistSpec { id: "Playlist_NoBuildBR_Squad", mode: "zero_build", aliases: &["zerobuildsquad", "zerobuildsquads", "zbsquad", "nobuildsquad", "nobuildsquads"] },
    PlaylistSpec { id: "Playlist_BlastBerry_Solo", mode: "reload", aliases: &["reload", "reloadsolo", "blastberrysolo"] },
    PlaylistSpec { id: "Playlist_Reload_Duo", mode: "reload", aliases: &["reloadduo", "blastberryduo"] },
    PlaylistSpec { id: "Playlist_BlastBerry_Squads", mode: "reload", aliases: &["reloadsquad", "reloadsquads", "blastberrysquad", "blastberrysquads"] },
    PlaylistSpec { id: "Playlist_OG_Solo", mode: "og", aliases: &["og", "ogsolo", "fortniteog", "figment", "figmentsolo"] },
    PlaylistSpec { id: "Playlist_OG_Duo", mode: "og", aliases: &["ogduo"] },
    PlaylistSpec { id: "Playlist_OG_Squad", mode: "og", aliases: &["ogsquad", "ogsquads"] },
    PlaylistSpec { id: "Playlist_ShowdownAlt_Solo", mode: "arenas", aliases: &["arena", "arenas", "boxfight", "showdown", "showdownalt", "showdownaltsolo"] },
    PlaylistSpec { id: "Playlist_Campaign_TwinePeaks", mode: "save_the_world", aliases: &["stw", "savetheworld", "campaign", "twine", "twinepeaks", "campaigntwinepeaks", "pve", "fortpve"] },
    PlaylistSpec { id: "Playlist_Campaign_Stonewood", mode: "save_the_world", aliases: &["stonewood", "campaignstonewood"] },
    PlaylistSpec { id: "Playlist_Campaign_Plankerton", mode: "save_the_world", aliases: &["plankerton", "campaignplankerton"] },
    PlaylistSpec { id: "Playlist_Campaign_CannyValley", mode: "save_the_world", aliases: &["canny", "cannyvalley", "campaigncannyvalley"] },
    PlaylistSpec { id: "Playlist_Ventures", mode: "save_the_world", aliases: &["ventures", "venture"] },
    PlaylistSpec { id: "Playlist_Dungeon", mode: "save_the_world", aliases: &["dungeon", "dungeons"] },
    PlaylistSpec { id: "Playlist_StormKing", mode: "save_the_world", aliases: &["stormking", "msk", "mythicstormking"] },
    PlaylistSpec { id: "Playlist_Endurance", mode: "save_the_world", aliases: &["endurance"] },
    PlaylistSpec { id: "Playlist_Outpost0", mode: "save_the_world", aliases: &["outpost", "outpost0", "ssd", "stormshield", "stormshielddefense"] },
    PlaylistSpec { id: "Playlist_RescueTheSurvivors", mode: "save_the_world", aliases: &["survivors", "rescuethesurvivors", "rescue"] },
    PlaylistSpec { id: "Playlist_DestroyTheEncampments", mode: "save_the_world", aliases: &["encampments", "destroytheencampments"] },
    PlaylistSpec { id: "Playlist_RetrieveTheData", mode: "save_the_world", aliases: &["rtd", "retrievethedata"] },
    PlaylistSpec { id: "Playlist_RideTheLightning", mode: "save_the_world", aliases: &["rtl", "ridethelightning"] },
    PlaylistSpec { id: "Playlist_DeliverTheBomb", mode: "save_the_world", aliases: &["dtb", "deliverthebomb"] },
    PlaylistSpec { id: "Playlist_EvacuateTheShelter", mode: "save_the_world", aliases: &["evacuate", "evacuatetheshelter"] },
    PlaylistSpec { id: "Playlist_LEGO_Odyssey", mode: "lego", aliases: &["lego", "legofortnite", "legoodyssey", "odyssey"] },
    PlaylistSpec { id: "Playlist_LEGO_BrickLife", mode: "lego", aliases: &["bricklife", "legobricklife", "brickbay"] },
    PlaylistSpec { id: "Playlist_FestivalMainStage", mode: "festival", aliases: &["festival", "festivalmainstage", "mainstage"] },
    PlaylistSpec { id: "Playlist_FestivalJamStage", mode: "festival", aliases: &["jamstage", "festivaljamstage", "jam"] },
    PlaylistSpec { id: "Playlist_PlaygroundV2", mode: "creative", aliases: &["creative", "playground", "playgroundv2", "playgroundv2"] },
    PlaylistSpec { id: "Playlist_Papaya", mode: "party_royale", aliases: &["partyroyale", "papaya"] },
    PlaylistSpec { id: "Playlist_Ballistic", mode: "ballistic", aliases: &["ballistic", "ballistic5v5"] },
    PlaylistSpec { id: "Playlist_DelMar", mode: "rocket_racing", aliases: &["delmar", "rocketracing", "rocket", "rocketleague"] },
    PlaylistSpec { id: "Playlist_PilgrimBattle", mode: "festival", aliases: &["pilgrim", "pilgrimbattle", "battlestage", "festivalbattlestage"] },
];

fn compact(input: &str) -> String {
    input.chars().filter(|c| c.is_ascii_alphanumeric()).collect()
}

fn canonical_stw_playlist(lower: &str) -> String {
    if lower.contains("dungeon") {
        "Playlist_Dungeon".to_string()
    } else if lower.contains("stormking") || lower.contains("msk") {
        "Playlist_StormKing".to_string()
    } else if lower.contains("endurance") {
        "Playlist_Endurance".to_string()
    } else if lower.contains("survivor") {
        "Playlist_RescueTheSurvivors".to_string()
    } else if lower.contains("encampment") {
        "Playlist_DestroyTheEncampments".to_string()
    } else if lower.contains("retrievethedata") || lower.contains("rtd") {
        "Playlist_RetrieveTheData".to_string()
    } else if lower.contains("ridethelightning") || lower.contains("rtl") {
        "Playlist_RideTheLightning".to_string()
    } else if lower.contains("deliverthebomb") || lower.contains("dtb") {
        "Playlist_DeliverTheBomb".to_string()
    } else if lower.contains("evacuate") {
        "Playlist_EvacuateTheShelter".to_string()
    } else if lower.contains("outpost") || lower.contains("ssd") || lower.contains("stormshield") {
        "Playlist_Outpost0".to_string()
    } else if lower.contains("ventures") || lower.contains("venture") {
        "Playlist_Ventures".to_string()
    } else if lower.contains("stonewood") {
        "Playlist_Campaign_Stonewood".to_string()
    } else if lower.contains("plankerton") {
        "Playlist_Campaign_Plankerton".to_string()
    } else if lower.contains("canny") {
        "Playlist_Campaign_CannyValley".to_string()
    } else {
        "Playlist_Campaign_TwinePeaks".to_string()
    }
}

fn is_stw_token(lower: &str) -> bool {
    [
        "campaign", "twine", "stonewood", "plankerton", "canny", "outpost", "ventures",
        "dungeon", "stormking", "msk", "stw", "savetheworld", "fortpve", "fortempty",
        "stormshield", "endurance", "survivors", "encampments", "retrievethedata",
        "ridethelightning", "deliverthebomb", "evacuate", "ssd",
    ]
    .iter()
    .any(|needle| lower.contains(needle))
}

/// Turn a playlist id, link code, mnemonic or mode name into a canonical playlist id.
pub fn resolve_playlist(raw: &str) -> Option<String> {
    let input = raw.trim();
    if input.is_empty() || input.len() > 120 {
        return None;
    }
    let lower = input.to_ascii_lowercase();
    let bare = lower.strip_prefix("playlist_").unwrap_or(&lower);
    let squashed = compact(&lower);
    let bare_squashed = compact(bare);

    for spec in PLAYLISTS {
        if spec.id.eq_ignore_ascii_case(input)
            || spec
                .aliases
                .iter()
                .any(|a| *a == lower || *a == bare || *a == squashed || *a == bare_squashed)
        {
            return Some(spec.id.to_string());
        }
    }

    // 12-digit UEFN island code.
    if input.len() == 12 && input.chars().all(|c| c.is_ascii_digit()) {
        return Some("Playlist_PlaygroundV2".to_string());
    }

    let has = |needles: &[&str]| needles.iter().any(|n| lower.contains(n));
    if is_stw_token(&lower) {
        return Some(canonical_stw_playlist(&lower));
    }
    if has(&["ballistic"]) {
        return Some("Playlist_Ballistic".to_string());
    }
    if has(&["delmar", "rocketracing", "rocketleague"]) {
        return Some("Playlist_DelMar".to_string());
    }
    if has(&["pilgrim", "battlestage"]) {
        return Some("Playlist_PilgrimBattle".to_string());
    }
    if has(&["bricklife", "brickbay"]) {
        return Some("Playlist_LEGO_BrickLife".to_string());
    }
    if has(&["lego", "odyssey"]) {
        return Some("Playlist_LEGO_Odyssey".to_string());
    }
    if has(&["jamstage"]) {
        return Some("Playlist_FestivalJamStage".to_string());
    }
    if has(&["festival", "mainstage"]) {
        return Some("Playlist_FestivalMainStage".to_string());
    }
    if has(&["papaya", "partyroyale"]) {
        return Some("Playlist_Papaya".to_string());
    }
    if has(&["playground", "creative", "uefn"]) {
        return Some("Playlist_PlaygroundV2".to_string());
    }
    if has(&["nobuild", "zerobuild"]) {
        let team = if has(&["squad"]) {
            "Squad"
        } else if has(&["trio"]) {
            "Trio"
        } else if has(&["duo"]) {
            "Duo"
        } else {
            "Solo"
        };
        return Some(format!("Playlist_NoBuildBR_{team}"));
    }
    if has(&["blastberry", "reload"]) {
        if has(&["squad"]) {
            return Some("Playlist_BlastBerry_Squads".to_string());
        }
        if has(&["duo"]) {
            return Some("Playlist_Reload_Duo".to_string());
        }
        return Some("Playlist_BlastBerry_Solo".to_string());
    }
    if has(&["showdown", "arena", "boxfight"]) {
        return Some("Playlist_ShowdownAlt_Solo".to_string());
    }
    if has(&["figment", "battleroyaleog", "og_solo", "ogsolo", "fortniteog"]) {
        return Some("Playlist_OG_Solo".to_string());
    }
    if has(&["battleroyale", "default", "solo", "duo", "trio", "squad"]) {
        let team = if has(&["squad"]) {
            "Squad"
        } else if has(&["trio"]) {
            "Trio"
        } else if has(&["duo"]) {
            "Duo"
        } else {
            "Solo"
        };
        return Some(format!("Playlist_Default{team}"));
    }
    None
}

pub fn is_stw_playlist(playlist_id: &str) -> bool {
    is_stw_token(&playlist_id.to_ascii_lowercase())
}

/// Matchmaking `GAMEMODE_s` attribute for a playlist.
pub fn game_mode_for_playlist(playlist_id: &str) -> &'static str {
    if is_stw_playlist(playlist_id) {
        "FORTEMPTY"
    } else {
        "FORTATHENA"
    }
}

fn collect_playlist_strings(value: Option<&Value>, out: &mut Vec<String>) {
    match value {
        Some(Value::String(s)) => {
            out.push(s.clone());
            if let Some(token) = token_from_bucket(s) {
                out.push(token);
            }
        }
        Some(Value::Array(items)) => {
            for item in items {
                if let Some(s) = item.as_str() {
                    out.push(s.to_string());
                }
            }
        }
        _ => {}
    }
}

/// Extract a canonical playlist from a JSON payload (MCP body, matchmaking request, ...).
pub fn playlist_from_json(value: &Value) -> Option<String> {
    let mut candidates: Vec<String> = Vec::new();
    for key in [
        "playlistId",
        "playlist_id",
        "playlistName",
        "playlist_name",
        "playlist",
        "linkCode",
        "link_code",
        "selectedPlaylist",
        "bucketId",
        "bucket_id",
    ] {
        collect_playlist_strings(value.get(key), &mut candidates);
    }
    if let Some(criteria) = value.get("criteria").and_then(Value::as_array) {
        for entry in criteria {
            let key = entry.get("key").and_then(Value::as_str).unwrap_or("");
            let lower_key = key.to_ascii_lowercase();
            if lower_key.contains("playlist") || lower_key == "gamemode_s" || lower_key == "mode" {
                collect_playlist_strings(entry.get("value"), &mut candidates);
            }
        }
    }
    candidates.into_iter().find_map(|c| resolve_playlist(&c))
}

/// Extract a playlist from a matchmaking bucket / query string such as
/// `FN:Playlist_NoBuildBR_Solo:...` or `playlist_blastberry_solo`.
pub fn token_from_bucket(raw: &str) -> Option<String> {
    let input = raw.trim();
    if input.is_empty() {
        return None;
    }
    let lower = input.to_ascii_lowercase();
    if let Some(idx) = lower.find("playlist_") {
        let rest = &input[idx..];
        let end = rest
            .find(|c: char| c == ':' || c == ' ' || c == '?' || c == '&' || c == '/')
            .unwrap_or(rest.len());
        if let Some(resolved) = resolve_playlist(&rest[..end]) {
            return Some(resolved);
        }
    }
    resolve_playlist(input)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn resolves_link_codes_and_playlist_ids() {
        assert_eq!(resolve_playlist("playlist_campaign_twinepeaks").as_deref(), Some("Playlist_Campaign_TwinePeaks"));
        assert_eq!(resolve_playlist("Playlist_NoBuildBR_Solo").as_deref(), Some("Playlist_NoBuildBR_Solo"));
        assert_eq!(resolve_playlist("zerobuild_duo").as_deref(), Some("Playlist_NoBuildBR_Duo"));
        assert_eq!(resolve_playlist("Playlist_BlastBerry_Squads").as_deref(), Some("Playlist_BlastBerry_Squads"));
        assert_eq!(resolve_playlist("stormking").as_deref(), Some("Playlist_StormKing"));
        assert_eq!(resolve_playlist("lego_odyssey").as_deref(), Some("Playlist_LEGO_Odyssey"));
        assert_eq!(resolve_playlist("festival_main_stage").as_deref(), Some("Playlist_FestivalMainStage"));
        assert_eq!(resolve_playlist("Playlist_Papaya").as_deref(), Some("Playlist_Papaya"));
        assert_eq!(resolve_playlist("not a mode"), None);
    }

    #[test]
    fn reads_matchmaking_request_criteria() {
        let body = json!({
            "criteria": [
                { "type": "EQUAL", "key": "REGION_s", "value": "NAE" },
                { "type": "EQUAL", "key": "PLAYLISTNAME_s", "value": "Playlist_BlastBerry_Solo" }
            ],
            "buildUniqueId": "4410",
            "maxResults": 30
        });
        assert_eq!(playlist_from_json(&body).as_deref(), Some("Playlist_BlastBerry_Solo"));
    }

    #[test]
    fn reads_mcp_and_bucket_payloads() {
        assert_eq!(playlist_from_json(&json!({ "playlistId": "Playlist_StormKing" })).as_deref(), Some("Playlist_StormKing"));
        assert_eq!(token_from_bucket("FN:Playlist_NoBuildBR_Squad:NAE:60").as_deref(), Some("Playlist_NoBuildBR_Squad"));
        assert_eq!(game_mode_for_playlist("Playlist_Campaign_TwinePeaks"), "FORTEMPTY");
        assert_eq!(game_mode_for_playlist("Playlist_DefaultSolo"), "FORTATHENA");
    }
}
