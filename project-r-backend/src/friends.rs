//! Local friends list, friend requests, presence and rich social profiles.
//!
//! The social graph is stored in the isolated vault meta table
//! (`social_graph_json`) so offline and online sessions stay apart.
//! Presence is in-memory only: an account is online while it polls, plays or
//! keeps an XMPP session open.

use chrono::{DateTime, Duration, Utc};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::BTreeMap;

pub const SOCIAL_GRAPH_META_KEY: &str = "social_graph_json";
pub const PRESENCE_TTL_SECONDS: i64 = 120;
pub const MATCH_PRESENCE_TTL_SECONDS: i64 = 1800;
pub const MAX_RECENT_PLAYERS: usize = 20;

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct SocialAccount {
    #[serde(default)]
    pub friends: Vec<String>,
    #[serde(default)]
    pub incoming: Vec<String>,
    #[serde(default)]
    pub outgoing: Vec<String>,
    #[serde(default)]
    pub blocked: Vec<String>,
    #[serde(default)]
    pub recent: Vec<String>,
    #[serde(default)]
    pub favorites: Vec<String>,
    #[serde(default)]
    pub created_at: Option<DateTime<Utc>>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct PresenceEntry {
    #[serde(default)]
    pub account_id: String,
    #[serde(default)]
    pub status: String,
    #[serde(default)]
    pub playlist_id: String,
    #[serde(default)]
    pub match_id: String,
    #[serde(default)]
    pub last_seen: Option<DateTime<Utc>>,
    #[serde(default)]
    pub source: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct SocialHub {
    #[serde(default)]
    pub accounts: BTreeMap<String, SocialAccount>,
    #[serde(default)]
    pub names: BTreeMap<String, String>,
    #[serde(skip)]
    pub presence: BTreeMap<String, PresenceEntry>,
}

pub fn valid_account_id(raw: &str) -> bool {
    let clean = raw.trim();
    !clean.is_empty()
        && clean.len() <= 64
        && clean
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-' || b == b'.')
}

fn same_account(a: &str, b: &str) -> bool {
    a.eq_ignore_ascii_case(b)
}

fn remove_from(list: &mut Vec<String>, id: &str) {
    list.retain(|entry| !same_account(entry, id));
}

fn push_unique(list: &mut Vec<String>, id: &str) {
    if !list.iter().any(|entry| same_account(entry, id)) {
        list.push(id.to_string());
    }
}

pub fn normalize_status(raw: &str) -> &'static str {
    match raw.trim().to_ascii_lowercase().as_str() {
        "in_match" | "in-match" | "playing" | "ingame" | "in_game" => "in_match",
        "in_lobby" | "in-lobby" | "lobby" | "away" => "in_lobby",
        "offline" => "offline",
        _ => "online",
    }
}

impl SocialHub {
    pub fn load(store: &crate::db::VaultStore) -> Self {
        store
            .get_meta(SOCIAL_GRAPH_META_KEY)
            .ok()
            .flatten()
            .and_then(|raw| serde_json::from_str::<SocialHub>(&raw).ok())
            .unwrap_or_default()
    }

    pub fn save(&self, store: &crate::db::VaultStore) -> Result<(), String> {
        let raw = serde_json::to_string(self).map_err(|e| format!("social serialize failed: {e}"))?;
        store.set_meta(SOCIAL_GRAPH_META_KEY, &raw)
    }

    fn account_mut(&mut self, account_id: &str) -> &mut SocialAccount {
        let entry = self.accounts.entry(account_id.to_string()).or_default();
        if entry.created_at.is_none() {
            entry.created_at = Some(Utc::now());
        }
        entry
    }

    pub fn note_name(&mut self, account_id: &str, display_name: &str) {
        let clean = display_name.trim();
        if !account_id.trim().is_empty() && !clean.is_empty() {
            self.names.insert(account_id.to_string(), clean.chars().take(64).collect());
            self.account_mut(account_id);
        }
    }

    pub fn display_name(&self, account_id: &str) -> String {
        if let Some(name) = self.names.get(account_id) {
            if !name.trim().is_empty() {
                return name.clone();
            }
        }
        if account_id == "ProjectR_OfflineUser" {
            return "mcarmiela".to_string();
        }
        account_id.to_string()
    }

    /// Resolve a typed friend name to an account id when the name is known.
    pub fn resolve_account(&self, raw: &str) -> String {
        let clean = raw.trim();
        if self.accounts.contains_key(clean) {
            return clean.to_string();
        }
        if let Some((id, _)) = self
            .names
            .iter()
            .find(|(_, name)| name.eq_ignore_ascii_case(clean))
        {
            return id.clone();
        }
        clean.to_string()
    }

    pub fn is_friend(&self, a: &str, b: &str) -> bool {
        self.accounts
            .get(a)
            .map(|acc| acc.friends.iter().any(|f| same_account(f, b)))
            .unwrap_or(false)
    }

    pub fn is_blocked(&self, a: &str, b: &str) -> bool {
        self.accounts
            .get(a)
            .map(|acc| acc.blocked.iter().any(|f| same_account(f, b)))
            .unwrap_or(false)
    }

    /// Send a friend request. A reverse pending request accepts automatically.
    pub fn send_request(&mut self, from: &str, to: &str) -> Result<Value, String> {
        let from = from.trim();
        let to = to.trim();
        if !valid_account_id(from) || !valid_account_id(to) {
            return Err("Invalid account id.".to_string());
        }
        if same_account(from, to) {
            return Err("You cannot add yourself as a friend.".to_string());
        }
        if self.is_blocked(to, from) || self.is_blocked(from, to) {
            return Err("Friend request blocked.".to_string());
        }
        if self.is_friend(from, to) {
            return Err("You are already friends.".to_string());
        }
        let reverse_pending = self
            .accounts
            .get(from)
            .map(|acc| acc.incoming.iter().any(|id| same_account(id, to)))
            .unwrap_or(false);
        if reverse_pending {
            self.accept_request(from, to)?;
            return Ok(json!({ "ok": true, "status": "accepted", "accountId": from, "friendId": to }));
        }
        {
            let from_acc = self.account_mut(from);
            if from_acc.outgoing.iter().any(|id| same_account(id, to)) {
                return Err("Friend request already sent.".to_string());
            }
            push_unique(&mut from_acc.outgoing, to);
        }
        let to_acc = self.account_mut(to);
        push_unique(&mut to_acc.incoming, from);
        Ok(json!({ "ok": true, "status": "requested", "accountId": from, "friendId": to }))
    }

    /// `from` accepts the request that `to` sent earlier.
    pub fn accept_request(&mut self, from: &str, to: &str) -> Result<Value, String> {
        let pending = self
            .accounts
            .get(from)
            .map(|acc| acc.incoming.iter().any(|id| same_account(id, to)))
            .unwrap_or(false);
        if !pending {
            return Err("No incoming friend request from that account.".to_string());
        }
        {
            let from_acc = self.account_mut(from);
            remove_from(&mut from_acc.incoming, to);
            push_unique(&mut from_acc.friends, to);
        }
        {
            let to_acc = self.account_mut(to);
            remove_from(&mut to_acc.outgoing, from);
            push_unique(&mut to_acc.friends, from);
        }
        Ok(json!({ "ok": true, "status": "accepted", "accountId": from, "friendId": to }))
    }

    /// Decline an incoming request or cancel an outgoing one.
    pub fn decline_request(&mut self, from: &str, to: &str) -> Result<Value, String> {
        {
            let from_acc = self.account_mut(from);
            remove_from(&mut from_acc.incoming, to);
            remove_from(&mut from_acc.outgoing, to);
        }
        {
            let to_acc = self.account_mut(to);
            remove_from(&mut to_acc.outgoing, from);
            remove_from(&mut to_acc.incoming, from);
        }
        Ok(json!({ "ok": true, "status": "removed", "accountId": from, "friendId": to }))
    }

    pub fn remove_friend(&mut self, from: &str, to: &str) -> Result<Value, String> {
        {
            let from_acc = self.account_mut(from);
            remove_from(&mut from_acc.friends, to);
            remove_from(&mut from_acc.incoming, to);
            remove_from(&mut from_acc.outgoing, to);
            remove_from(&mut from_acc.favorites, to);
        }
        {
            let to_acc = self.account_mut(to);
            remove_from(&mut to_acc.friends, from);
            remove_from(&mut to_acc.incoming, from);
            remove_from(&mut to_acc.outgoing, from);
            remove_from(&mut to_acc.favorites, from);
        }
        Ok(json!({ "ok": true, "status": "removed", "accountId": from, "friendId": to }))
    }

    pub fn block_user(&mut self, from: &str, to: &str) -> Result<Value, String> {
        if same_account(from, to) {
            return Err("You cannot block yourself.".to_string());
        }
        let _ = self.remove_friend(from, to)?;
        {
            let from_acc = self.account_mut(from);
            push_unique(&mut from_acc.blocked, to);
            remove_from(&mut from_acc.recent, to);
        }
        {
            let to_acc = self.account_mut(to);
            remove_from(&mut to_acc.outgoing, from);
            remove_from(&mut to_acc.incoming, from);
        }
        Ok(json!({ "ok": true, "status": "blocked", "accountId": from, "friendId": to }))
    }

    pub fn unblock_user(&mut self, from: &str, to: &str) -> Result<Value, String> {
        let acc = self.account_mut(from);
        remove_from(&mut acc.blocked, to);
        Ok(json!({ "ok": true, "status": "unblocked", "accountId": from, "friendId": to }))
    }

    pub fn toggle_favorite(&mut self, from: &str, to: &str) -> Result<Value, String> {
        if !self.is_friend(from, to) {
            return Err("You can only favorite friends.".to_string());
        }
        let favorite = {
            let acc = self.account_mut(from);
            let exists = acc.favorites.iter().any(|id| same_account(id, to));
            if exists {
                remove_from(&mut acc.favorites, to);
                false
            } else {
                push_unique(&mut acc.favorites, to);
                true
            }
        };
        Ok(json!({ "ok": true, "accountId": from, "friendId": to, "favorite": favorite }))
    }

    pub fn record_recent(&mut self, account: &str, other: &str) {
        if account.trim().is_empty() || other.trim().is_empty() || same_account(account, other) {
            return;
        }
        if self.is_blocked(account, other) {
            return;
        }
        let acc = self.account_mut(account);
        remove_from(&mut acc.recent, other);
        acc.recent.insert(0, other.to_string());
        acc.recent.truncate(MAX_RECENT_PLAYERS);
    }

    pub fn set_presence(
        &mut self,
        account_id: &str,
        status: &str,
        playlist_id: &str,
        match_id: &str,
        source: &str,
    ) {
        let clean = account_id.trim();
        if clean.is_empty() {
            return;
        }
        let status = normalize_status(status);
        let entry = self
            .presence
            .entry(clean.to_string())
            .or_insert_with(|| PresenceEntry {
                account_id: clean.to_string(),
                ..Default::default()
            });
        entry.account_id = clean.to_string();
        entry.status = status.to_string();
        if !playlist_id.trim().is_empty() {
            entry.playlist_id = playlist_id.trim().to_string();
        }
        if !match_id.trim().is_empty() {
            entry.match_id = match_id.trim().to_string();
        }
        if status == "online" || status == "offline" {
            if status == "online" {
                entry.playlist_id.clear();
                entry.match_id.clear();
            }
        }
        entry.last_seen = Some(Utc::now());
        entry.source = source.to_string();
    }

    /// Mark the account online if it was offline; keep its current activity otherwise.
    pub fn heartbeat(&mut self, account_id: &str, source: &str) {
        let clean = account_id.trim();
        if clean.is_empty() {
            return;
        }
        let current = self.effective_status(clean);
        if current.0 == "offline" {
            self.set_presence(clean, "online", "", "", source);
        } else if let Some(entry) = self.presence.get_mut(clean) {
            entry.last_seen = Some(Utc::now());
            if entry.source.is_empty() {
                entry.source = source.to_string();
            }
        }
    }

    pub fn find_online_account(&self, raw: &str) -> String {
        if self.presence.contains_key(raw) {
            return raw.to_string();
        }
        self.presence
            .keys()
            .find(|id| id.eq_ignore_ascii_case(raw))
            .cloned()
            .unwrap_or_else(|| raw.to_string())
    }

    /// Effective presence: `(status, playlist_id, match_id)`.
    pub fn effective_status(&self, account_id: &str) -> (String, String, String) {
        let Some(entry) = self.presence.get(account_id) else {
            return ("offline".to_string(), String::new(), String::new());
        };
        let Some(last_seen) = entry.last_seen else {
            return ("offline".to_string(), String::new(), String::new());
        };
        let age = Utc::now().signed_duration_since(last_seen);
        let ttl = if entry.status == "in_match" {
            MATCH_PRESENCE_TTL_SECONDS
        } else {
            PRESENCE_TTL_SECONDS
        };
        if entry.status == "offline" || age > Duration::seconds(ttl) {
            return ("offline".to_string(), String::new(), String::new());
        }
        (entry.status.clone(), entry.playlist_id.clone(), entry.match_id.clone())
    }

    pub fn is_online(&self, account_id: &str) -> bool {
        self.effective_status(account_id).0 != "offline"
    }

    pub fn online_friends(&self, account_id: &str) -> Vec<String> {
        self.accounts
            .get(account_id)
            .map(|acc| {
                acc.friends
                    .iter()
                    .filter(|id| self.is_online(id))
                    .cloned()
                    .collect()
            })
            .unwrap_or_default()
    }

    /// Online accounts that have `account_id` as a friend (for presence fan-out).
    pub fn friends_of(&self, account_id: &str) -> Vec<String> {
        self.accounts
            .get(account_id)
            .map(|acc| acc.friends.clone())
            .unwrap_or_default()
    }

    pub fn mark_offline(&mut self, account_id: &str) {
        if let Some(entry) = self.presence.get_mut(account_id) {
            entry.status = "offline".to_string();
            entry.playlist_id.clear();
            entry.match_id.clear();
            entry.last_seen = Some(Utc::now());
            entry.source = "xmpp_disconnect".to_string();
        }
        let friends = self.friends_of(account_id);
        let _ = friends;
        self.account_mut(account_id);
    }

    /// Fortnite `GET /friends/api/public/friends/:account_id` array.
    pub fn public_friends(&self, account_id: &str) -> Vec<Value> {
        let now = Utc::now();
        let acc = self.accounts.get(account_id).cloned().unwrap_or_default();
        let created = acc
            .created_at
            .unwrap_or(now)
            .to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
        let mut out = Vec::new();
        for friend_id in &acc.friends {
            out.push(json!({
                "accountId": friend_id,
                "status": "ACCEPTED",
                "direction": "OUTBOUND",
                "created": created,
                "favorite": acc.favorites.iter().any(|f| same_account(f, friend_id)),
                "modified": created,
                "alias": self.display_name(friend_id),
                "note": "",
                "mutual": 0,
                "connection": null
            }));
        }
        for friend_id in &acc.incoming {
            out.push(json!({
                "accountId": friend_id,
                "status": "PENDING",
                "direction": "INBOUND",
                "created": created,
                "favorite": false,
                "modified": created,
                "alias": self.display_name(friend_id),
                "note": "",
                "mutual": 0,
                "connection": null
            }));
        }
        for friend_id in &acc.outgoing {
            out.push(json!({
                "accountId": friend_id,
                "status": "PENDING",
                "direction": "OUTBOUND",
                "created": created,
                "favorite": false,
                "modified": created,
                "alias": self.display_name(friend_id),
                "note": "",
                "mutual": 0,
                "connection": null
            }));
        }
        out
    }

    /// Fortnite `GET /friends/api/v1/:account_id/summary`.
    /// `rich_profile` returns the stats + cosmetics block for a friend account.
    pub fn summary(&self, account_id: &str, rich_profile: &dyn Fn(&str) -> Value) -> Value {
        let now = Utc::now();
        let acc = self.accounts.get(account_id).cloned().unwrap_or_default();
        let created = acc
            .created_at
            .unwrap_or(now)
            .to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
        let build_entry = |friend_id: &str, favorite: bool| -> Value {
            let rich = rich_profile(friend_id);
            let mut entry = json!({
                "accountId": friend_id,
                "favorite": favorite,
                "created": created,
                "note": "",
                "alias": self.display_name(friend_id),
                "mutual": 0,
                "connection": null
            });
            if let (Some(map), Some(rich_map)) = (entry.as_object_mut(), rich.as_object()) {
                for (key, value) in rich_map {
                    map.insert(key.clone(), value.clone());
                }
            }
            entry
        };
        let friends: Vec<Value> = acc
            .friends
            .iter()
            .map(|id| build_entry(id, acc.favorites.iter().any(|f| same_account(f, id))))
            .collect();
        let incoming: Vec<Value> = acc.incoming.iter().map(|id| build_entry(id, false)).collect();
        let outgoing: Vec<Value> = acc.outgoing.iter().map(|id| build_entry(id, false)).collect();
        json!({
            "friends": friends,
            "incoming": incoming,
            "outgoing": outgoing,
            "suggested": [],
            "blocklist": acc.blocked,
            "settings": { "acceptInvites": "public" }
        })
    }

    /// Roster `(account_id, display_name)` pairs for XMPP roster IQ results.
    pub fn roster_items(&self, account_id: &str) -> Vec<(String, String)> {
        self.accounts
            .get(account_id)
            .map(|acc| {
                acc.friends
                    .iter()
                    .map(|id| (id.clone(), self.display_name(id)))
                    .collect()
            })
            .unwrap_or_default()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rich(account_id: &str) -> Value {
        json!({
            "accountId": account_id,
            "displayName": format!("Name-{account_id}"),
            "online": true,
            "status": "in_lobby",
            "stats": { "accountLevel": 200, "wins": 5 },
            "cosmetics": {
                "character": { "templateId": "AthenaCharacter:CID_028_Athena_Commando_F", "iconUrl": "/api/assets/png/characters/cid_028_athena_commando_f" }
            },
            "iconUrl": "/api/assets/png/characters/cid_028_athena_commando_f"
        })
    }

    #[test]
    fn request_accept_remove_and_auto_accept() {
        let mut hub = SocialHub::default();
        let sent = hub.send_request("PlayerA", "PlayerB").unwrap();
        assert_eq!(sent["status"], json!("requested"));
        assert!(hub.send_request("PlayerA", "PlayerB").is_err());
        assert!(hub.public_friends("PlayerB").iter().any(|f| f["accountId"] == json!("PlayerA") && f["status"] == json!("PENDING") && f["direction"] == json!("INBOUND")));
        hub.record_recent("PlayerB", "PlayerA");
        let accepted = hub.accept_request("PlayerB", "PlayerA").unwrap();
        assert_eq!(accepted["status"], json!("accepted"));
        assert!(hub.is_friend("PlayerA", "PlayerB"));
        assert!(hub.is_friend("PlayerB", "PlayerA"));
        assert_eq!(hub.accounts["PlayerB"].recent, vec!["PlayerA".to_string()]);
        // Reverse request between friends is rejected.
        assert!(hub.send_request("PlayerB", "PlayerA").is_err());
        hub.remove_friend("PlayerB", "PlayerA").unwrap();
        assert!(!hub.is_friend("PlayerA", "PlayerB"));
        // Mutual pending requests accept automatically.
        hub.send_request("PlayerA", "PlayerC").unwrap();
        let auto = hub.send_request("PlayerC", "PlayerA").unwrap();
        assert_eq!(auto["status"], json!("accepted"));
        assert!(hub.is_friend("PlayerA", "PlayerC"));
    }

    #[test]
    fn block_hides_relation_and_stops_requests() {
        let mut hub = SocialHub::default();
        hub.send_request("A", "B").unwrap();
        hub.accept_request("B", "A").unwrap();
        hub.block_user("A", "B").unwrap();
        assert!(!hub.is_friend("A", "B"));
        assert!(hub.is_blocked("A", "B"));
        assert!(hub.send_request("B", "A").is_err());
        hub.record_recent("A", "B");
        assert!(hub.accounts["A"].recent.is_empty());
        hub.unblock_user("A", "B").unwrap();
        assert!(hub.send_request("A", "B").is_ok());
    }

    #[test]
    fn favorites_and_summary_carry_stats_and_icons() {
        let mut hub = SocialHub::default();
        hub.send_request("A", "B").unwrap();
        hub.accept_request("B", "A").unwrap();
        hub.send_request("C", "A").unwrap();
        hub.toggle_favorite("A", "B").unwrap();
        let summary = hub.summary("A", &rich);
        let friend = &summary["friends"][0];
        assert_eq!(friend["accountId"], json!("B"));
        assert_eq!(friend["favorite"], json!(true));
        assert_eq!(friend["stats"]["accountLevel"], json!(200));
        assert_eq!(friend["cosmetics"]["character"]["templateId"], json!("AthenaCharacter:CID_028_Athena_Commando_F"));
        assert!(friend["iconUrl"].as_str().unwrap().contains("/api/assets/png/characters/"));
        assert_eq!(summary["incoming"][0]["accountId"], json!("C"));
        assert_eq!(summary["incoming"][0]["stats"]["wins"], json!(5));
        assert_eq!(hub.roster_items("A").len(), 1);
        let public = hub.public_friends("A");
        assert_eq!(public.len(), 2);
        assert!(public.iter().any(|f| f["accountId"] == json!("C") && f["status"] == json!("PENDING")));
    }

    #[test]
    fn presence_tracks_lobby_match_and_offline() {
        let mut hub = SocialHub::default();
        assert_eq!(hub.effective_status("A").0, "offline");
        hub.set_presence("A", "in_match", "Playlist_DefaultSolo", "match-1", "matchmaking");
        let (status, playlist, match_id) = hub.effective_status("A");
        assert_eq!(status, "in_match");
        assert_eq!(playlist, "Playlist_DefaultSolo");
        assert_eq!(match_id, "match-1");
        hub.set_presence("A", "online", "", "", "heartbeat");
        assert_eq!(hub.effective_status("A").0, "online");
        hub.mark_offline("A");
        assert!(!hub.is_online("A"));
        // Force-expire a presence entry.
        hub.set_presence("B", "online", "", "", "heartbeat");
        hub.presence.get_mut("B").unwrap().last_seen = Some(Utc::now() - Duration::seconds(PRESENCE_TTL_SECONDS + 5));
        assert!(!hub.is_online("B"));
        hub.heartbeat("B", "poll");
        assert!(hub.is_online("B"));
    }

    #[test]
    fn hub_round_trips_through_json() {
        let mut hub = SocialHub::default();
        hub.note_name("A", "Alice");
        hub.send_request("A", "B").unwrap();
        let raw = serde_json::to_string(&hub).unwrap();
        let back: SocialHub = serde_json::from_str(&raw).unwrap();
        assert_eq!(back.display_name("A"), "Alice");
        assert_eq!(back.resolve_account("alice"), "A");
        assert_eq!(back.accounts["B"].incoming, vec!["A".to_string()]);
        assert!(back.presence.is_empty());
    }
}
