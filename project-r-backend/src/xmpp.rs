use crate::friends::SocialHub;
use futures_util::{SinkExt, StreamExt};
use quick_xml::events::{BytesEnd, BytesStart, BytesText, Event};
use quick_xml::{Reader, Writer};
use project_r_shared::is_private_lan_ipv4;
use std::collections::HashMap;
use std::io::Cursor;
use std::sync::{Arc, RwLock};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::{broadcast, mpsc};
use tokio_tungstenite::tungstenite::Message;
use tracing::{info, warn};

#[derive(Debug, Clone)]
pub struct XmppChatLine {
    pub from: String,
    pub to: String,
    pub body: String,
}

/// Build a chat message stanza. Used for replies to lobby-bot chat commands.
pub fn build_chat_stanza(to_account: &str, from_jid: &str, body: &str) -> String {
    let mut writer = Writer::new(Cursor::new(Vec::new()));
    let to_jid = format!("{to_account}@projectr.local");
    let mut msg = BytesStart::new("message");
    msg.push_attribute(("from", from_jid));
    msg.push_attribute(("to", to_jid.as_str()));
    msg.push_attribute(("type", "chat"));
    let _ = writer.write_event(Event::Start(msg));
    let _ = writer.write_event(Event::Start(BytesStart::new("body")));
    let _ = writer.write_event(Event::Text(BytesText::new(body)));
    let _ = writer.write_event(Event::End(BytesEnd::new("body")));
    let _ = writer.write_event(Event::End(BytesEnd::new("message")));
    String::from_utf8(writer.into_inner().into_inner()).unwrap_or_default()
}

fn extract_attr(stanza: &str, name: &str) -> Option<String> {
    for quote in ['"', '\''] {
        let needle = format!("{name}={quote}");
        if let Some(idx) = stanza.find(&needle) {
            let rest = &stanza[idx + needle.len()..];
            if let Some(end) = rest.find(quote) {
                return Some(rest[..end].to_string());
            }
        }
    }
    None
}

#[derive(Debug, Clone)]
pub struct XmppSessionToken {
    pub account_id: String,
    pub expires_at: i64,
}

pub fn build_profile_updated_stanza(
    account_id: &str,
    profile_id: &str,
    profile_revision: u64,
    reason: &str,
) -> String {
    let mut writer = Writer::new(Cursor::new(Vec::new()));
    let to_jid = format!("{account_id}@projectr.local");
    let mut msg = BytesStart::new("message");
    msg.push_attribute(("from", "xmpp-admin@projectr.local"));
    msg.push_attribute(("to", to_jid.as_str()));
    msg.push_attribute(("type", "chat"));
    let _ = writer.write_event(Event::Start(msg));

    let _ = writer.write_event(Event::Start(BytesStart::new("body")));
    let payload = serde_json::json!({
        "type": "com.epicgames.mcp.profileUpdated",
        "profileId": profile_id,
        "profileRevision": profile_revision,
        "payload": {
            "profileId": profile_id,
            "profileRevision": profile_revision,
            "reason": reason,
            "refreshProfile": true
        },
        "timestamp": chrono::Utc::now().to_rfc3339()
    })
    .to_string();
    let _ = writer.write_event(Event::Text(BytesText::new(&payload)));
    let _ = writer.write_event(Event::End(BytesEnd::new("body")));
    let _ = writer.write_event(Event::End(BytesEnd::new("message")));

    String::from_utf8(writer.into_inner().into_inner()).unwrap_or_default()
}

pub fn build_profile_refresh_stanza(account_id: &str, reason: &str) -> String {
    let mut writer = Writer::new(Cursor::new(Vec::new()));
    let to_jid = format!("{account_id}@projectr.local");
    let mut msg = BytesStart::new("message");
    msg.push_attribute(("from", "xmpp-admin@projectr.local"));
    msg.push_attribute(("to", to_jid.as_str()));
    msg.push_attribute(("type", "chat"));
    let _ = writer.write_event(Event::Start(msg));

    let _ = writer.write_event(Event::Start(BytesStart::new("body")));
    let payload = serde_json::json!({
        "type": "com.epicgames.gift.received",
        "payload": {
            "reason": reason,
            "refreshProfile": true
        },
        "timestamp": chrono::Utc::now().to_rfc3339()
    })
    .to_string();
    let _ = writer.write_event(Event::Text(BytesText::new(&payload)));
    let _ = writer.write_event(Event::End(BytesEnd::new("body")));
    let _ = writer.write_event(Event::End(BytesEnd::new("message")));

    String::from_utf8(writer.into_inner().into_inner()).unwrap_or_default()
}

pub fn build_party_event_stanza(
    recipient_account_id: &str,
    party_id: &str,
    event_type: &str,
    actor_account_id: &str,
) -> String {
    let mut writer = Writer::new(Cursor::new(Vec::new()));
    let to_jid = format!("{recipient_account_id}@projectr.local");
    let mut msg = BytesStart::new("message");
    msg.push_attribute(("from", "party-service@projectr.local"));
    msg.push_attribute(("to", to_jid.as_str()));
    msg.push_attribute(("type", "chat"));
    let _ = writer.write_event(Event::Start(msg));

    let _ = writer.write_event(Event::Start(BytesStart::new("body")));
    let payload = serde_json::json!({
        "type": event_type,
        "party_id": party_id,
        "account_id": actor_account_id,
        "sent": chrono::Utc::now().to_rfc3339()
    })
    .to_string();
    let _ = writer.write_event(Event::Text(BytesText::new(&payload)));
    let _ = writer.write_event(Event::End(BytesEnd::new("body")));
    let _ = writer.write_event(Event::End(BytesEnd::new("message")));

    String::from_utf8(writer.into_inner().into_inner()).unwrap_or_default()
}

fn extract_recipient_account(stanza: &str) -> Option<String> {
    if !stanza.starts_with("<message ") {
        return None;
    }
    let idx = stanza.find("to=\"")?;
    let rest = &stanza[idx + 4..];
    let end = rest.find('"')?;
    let jid = &rest[..end];
    jid.split('@').next().map(ToString::to_string)
}

fn parse_stanza_action(xml_text: &str) -> Option<(String, Option<String>, Option<String>)> {
    let mut reader = Reader::from_str(xml_text);
    reader.config_mut().trim_text(true);
    let mut buf = Vec::new();
    let mut tag = None;
    let mut id = None;
    let mut text = None;
    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(e)) | Ok(Event::Empty(e)) => {
                if tag.is_none() {
                    tag = Some(String::from_utf8_lossy(e.name().as_ref()).to_string());
                }
                for attr in e.attributes().flatten() {
                    if attr.key.as_ref() == b"id" && id.is_none() {
                        id = Some(String::from_utf8_lossy(&attr.value).to_string());
                    }
                }
            }
            Ok(Event::Text(e)) => text = Some(e.unescape().unwrap_or_default().into_owned()),
            Ok(Event::Eof) => return tag.map(|tag| (tag, id, text)),
            Err(_) => return None,
            _ => {}
        }
        buf.clear();
    }
}

fn decode_base64(value: &str) -> Option<Vec<u8>> {
    let mut out = Vec::with_capacity(value.len() * 3 / 4);
    let mut acc = 0u32;
    let mut bits = 0u32;
    for &byte in value.as_bytes() {
        if byte == b'=' {
            break;
        }
        let val = match byte {
            b'A'..=b'Z' => (byte - b'A') as u32,
            b'a'..=b'z' => (byte - b'a' + 26) as u32,
            b'0'..=b'9' => (byte - b'0' + 52) as u32,
            b'+' => 62,
            b'/' => 63,
            _ => continue,
        };
        acc = (acc << 6) | val;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push(((acc >> bits) & 0xff) as u8);
        }
    }
    Some(out)
}

fn is_valid_xmpp_username(user: &str) -> bool {
    !user.is_empty()
        && user.len() <= 64
        && user
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-' || b == b'.')
}

fn authenticate_xmpp_user(
    auth_text: Option<&str>,
    tokens: &HashMap<String, XmppSessionToken>,
) -> Option<String> {
    let raw = auth_text?;
    let decoded = decode_base64(raw)?;
    let mut fields = decoded.splitn(3, |byte| *byte == 0);
    let authzid = fields.next()?;
    let username = fields.next()?;
    let password = fields.next()?;
    if !authzid.is_empty() || username.is_empty() {
        return None;
    }
    let user_str = std::str::from_utf8(username).ok()?;
    if !is_valid_xmpp_username(user_str) {
        return None;
    }
    let token = std::str::from_utf8(password).ok()?;
    let entry = tokens.get(token)?;
    if entry.expires_at <= chrono::Utc::now().timestamp() {
        return None;
    }
    let matches_account = entry.account_id == user_str
        || (entry.account_id == "ProjectR_OfflineUser" && user_str == "ProjectRUser");
    matches_account.then(|| entry.account_id.clone())
}

#[cfg(test)]
fn is_valid_xmpp_auth(auth_text: Option<&str>, tokens: &HashMap<String, XmppSessionToken>) -> bool {
    authenticate_xmpp_user(auth_text, tokens).is_some()
}

/// Presence stanza sent from `from_account` to `to_account`.
/// `status` is one of online, in_lobby, in_match or offline.
pub fn build_presence_stanza_to(
    from_account: &str,
    to_account: &str,
    resource: &str,
    status: &str,
    playlist_id: &str,
    match_id: &str,
) -> String {
    let mut writer = Writer::new(Cursor::new(Vec::new()));
    let from_jid = format!("{from_account}@projectr.local/{resource}");
    let to_jid = format!("{to_account}@projectr.local");
    let offline = status == "offline";
    let mut pres = BytesStart::new("presence");
    if offline {
        pres.push_attribute(("type", "unavailable"));
    }
    pres.push_attribute(("from", from_jid.as_str()));
    pres.push_attribute(("to", to_jid.as_str()));
    let _ = writer.write_event(Event::Start(pres));
    if !offline {
        let _ = writer.write_event(Event::Start(BytesStart::new("status")));
        let status_label = if status == "in_match" { "Playing" } else { "Online" };
        let mut properties = serde_json::Map::new();
        properties.insert("bIsPlaying".to_string(), serde_json::json!(status == "in_match"));
        properties.insert("bIsJoinable".to_string(), serde_json::json!(status == "in_lobby"));
        if !playlist_id.is_empty() {
            properties.insert("playlist".to_string(), serde_json::json!(playlist_id));
        }
        if !match_id.is_empty() {
            properties.insert("matchId".to_string(), serde_json::json!(match_id));
        }
        let payload = serde_json::json!({
            "Status": status_label,
            "SessionId": "projectr",
            "bHasVoiceSupport": false,
            "Properties": properties,
            "Timestamp": chrono::Utc::now().to_rfc3339()
        })
        .to_string();
        let _ = writer.write_event(Event::Text(BytesText::new(&payload)));
        let _ = writer.write_event(Event::End(BytesEnd::new("status")));
    }
    let _ = writer.write_event(Event::End(BytesEnd::new("presence")));
    String::from_utf8(writer.into_inner().into_inner()).unwrap_or_default()
}

fn xml_escape(input: &str) -> String {
    input
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&apos;")
}

fn build_roster_iq_result(iq_id: &str, to_account: &str, items: &[(String, String)]) -> String {
    let mut out = format!(
        "<iq type='result' id='{}' from='projectr.local' to='{}@projectr.local'><query xmlns='jabber:iq:roster'>",
        xml_escape(iq_id),
        xml_escape(to_account)
    );
    for (account_id, name) in items {
        out.push_str(&format!(
            "<item jid='{}@projectr.local' name='{}' subscription='both' ask='subscribe'/>",
            xml_escape(account_id),
            xml_escape(name)
        ));
    }
    out.push_str("</query></iq>");
    out
}

/// Presence fan-out stanzas for `account_id`: its own status to each online
/// friend, plus every friend's status back to the account.
fn friend_presence_fanout(hub: &SocialHub, account_id: &str, resource: &str) -> Vec<String> {
    let mut stanzas = Vec::new();
    let (status, playlist, match_id) = hub.effective_status(account_id);
    stanzas.push(build_presence_stanza_to(
        account_id,
        account_id,
        resource,
        &status,
        &playlist,
        &match_id,
    ));
    for friend in hub.friends_of(account_id) {
        if hub.is_online(&friend) {
            stanzas.push(build_presence_stanza_to(
                account_id,
                &friend,
                resource,
                &status,
                &playlist,
                &match_id,
            ));
        }
        let (f_status, f_playlist, f_match) = hub.effective_status(&friend);
        stanzas.push(build_presence_stanza_to(
            &friend,
            account_id,
            resource,
            &f_status,
            &f_playlist,
            &f_match,
        ));
    }
    stanzas
}

async fn handle_xmpp_connection(
    stream: TcpStream,
    tx: broadcast::Sender<String>,
    mut refresh_rx: broadcast::Receiver<String>,
    allow_private_lan: bool,
    access_tokens: Arc<RwLock<HashMap<String, XmppSessionToken>>>,
    chat_tx: mpsc::UnboundedSender<XmppChatLine>,
    social: Arc<RwLock<SocialHub>>,
) {
    let peer_is_allowed = stream
        .peer_addr()
        .map(|addr| {
            let ip = addr.ip();
            ip.is_loopback()
                || (allow_private_lan && ip.is_ipv4() && is_private_lan_ipv4(&ip.to_string()))
        })
        .unwrap_or(false);
    if !peer_is_allowed {
        return;
    }
    let ws = match tokio_tungstenite::accept_async(stream).await {
        Ok(ws) => ws,
        Err(err) => {
            warn!("[ProjectR-XMPP] WebSocket handshake failed: {err}");
            return;
        }
    };

    let (mut write, mut read) = ws.split();
    let mut authenticated_user: Option<String> = None;

    loop {
        tokio::select! {
            inbound = read.next() => {
                match inbound {
                    Some(Ok(Message::Text(txt))) => {
                        if let Some((tag, id, auth_text)) = parse_stanza_action(&txt) {
                            let reply = match tag.as_str() {
                                "open" | "stream:stream" => {
                                    "<open xmlns='urn:ietf:params:xml:ns:xmpp-framing' from='projectr.local' id='projectr_xmpp_1' version='1.0'/>".to_string()
                                }
                                "auth" => {
                                    let authed = access_tokens
                                        .read()
                                        .ok()
                                        .and_then(|tokens| authenticate_xmpp_user(auth_text.as_deref(), &tokens));
                                    if let Some(user) = authed {
                                        authenticated_user = Some(user.clone());
                                        if let Ok(mut hub) = social.write() {
                                            hub.heartbeat(&user, "xmpp");
                                            for stanza in friend_presence_fanout(&hub, &user, "ProjectR") {
                                                let _ = tx.send(stanza);
                                            }
                                        }
                                        "<success xmlns='urn:ietf:params:xml:ns:xmpp-sasl'/>".to_string()
                                    } else {
                                        "<failure xmlns='urn:ietf:params:xml:ns:xmpp-sasl'><not-authorized/></failure>".to_string()
                                    }
                                }
                                "iq" => {
                                    let iq_id = id.unwrap_or_else(|| "iq_1".to_string());
                                    if txt.contains("<bind") {
                                        let user = authenticated_user.as_deref().unwrap_or("ProjectR_OfflineUser");
                                        format!(
                                            "<iq type='result' id='{iq_id}' from='projectr.local' to='{user}@projectr.local'><bind xmlns='urn:ietf:params:xml:ns:xmpp-bind'><jid>{user}@projectr.local/ProjectR</jid></bind></iq>"
                                        )
                                    } else if txt.contains("jabber:iq:roster") {
                                        let user = authenticated_user.as_deref().unwrap_or("ProjectR_OfflineUser");
                                        let items = social
                                            .read()
                                            .map(|hub| hub.roster_items(user))
                                            .unwrap_or_default();
                                        build_roster_iq_result(&iq_id, user, &items)
                                    } else {
                                        format!("<iq type='result' id='{iq_id}' from='projectr.local'/>")
                                    }
                                }
                                "message" => {
                                    // Inbound party chat / whisper text goes to the lobby bot manager
                                    // (local `!commands` only; nothing leaves this machine) and is
                                    // relayed to a real local friend when the recipient is one.
                                    if let (Some(user), Some(body)) = (authenticated_user.as_ref(), auth_text.as_ref()) {
                                        let clean = body.trim();
                                        if !clean.is_empty() {
                                            let to_raw = extract_attr(&txt, "to").unwrap_or_default();
                                            let to_account = to_raw
                                                .split('@')
                                                .next()
                                                .unwrap_or("")
                                                .trim()
                                                .to_string();
                                            if !to_account.is_empty()
                                                && to_account != "party-service"
                                                && !to_account.eq_ignore_ascii_case(user.as_str())
                                            {
                                                let relay = build_chat_stanza(
                                                    &to_account,
                                                    &format!("{user}@projectr.local/ProjectR"),
                                                    clean,
                                                );
                                                let _ = tx.send(relay);
                                            }
                                            let _ = chat_tx.send(XmppChatLine {
                                                from: user.clone(),
                                                to: to_raw,
                                                body: clean.to_string(),
                                            });
                                        }
                                    }
                                    String::new()
                                }
                                "presence" => {
                                    if let Some(ref user) = authenticated_user {
                                        let mut fanout = Vec::new();
                                        if let Ok(mut hub) = social.write() {
                                            hub.heartbeat(user, "xmpp");
                                            fanout = friend_presence_fanout(&hub, user, "ProjectR");
                                        }
                                        for stanza in fanout {
                                            let _ = tx.send(stanza);
                                        }
                                        String::new()
                                    } else {
                                        String::new()
                                    }
                                }
                                _ => String::new(),
                            };
                            if !reply.is_empty() && write.send(Message::Text(reply)).await.is_err() {
                                break;
                            }
                        }
                    }
                    Some(Ok(Message::Close(_))) | None => break,
                    Some(Err(_)) => break,
                    _ => {}
                }
            }
            broadcast_msg = refresh_rx.recv() => {
                if let Ok(stanza) = broadcast_msg {
                    // Directed <message to="account@projectr.local"> stanzas only go to the intended account.
                    if let Some(target_acc) = extract_recipient_account(&stanza) {
                        if authenticated_user.as_deref() != Some(target_acc.as_str()) {
                            continue;
                        }
                    }
                    if write.send(Message::Text(stanza)).await.is_err() {
                        break;
                    }
                }
            }
        }
    }

    if let Some(user) = authenticated_user {
        let mut fanout = Vec::new();
        if let Ok(mut hub) = social.write() {
            hub.mark_offline(&user);
            for friend in hub.friends_of(&user) {
                if hub.is_online(&friend) {
                    fanout.push(build_presence_stanza_to(&user, &friend, "ProjectR", "offline", "", ""));
                }
            }
        }
        for stanza in fanout {
            let _ = tx.send(stanza);
        }
    }
}

pub async fn run_xmpp_server(
    addr: String,
    tx: broadcast::Sender<String>,
    allow_private_lan: bool,
    access_tokens: Arc<RwLock<HashMap<String, XmppSessionToken>>>,
    chat_tx: mpsc::UnboundedSender<XmppChatLine>,
    social: Arc<RwLock<SocialHub>>,
) -> Result<(), String> {
    let listener = TcpListener::bind(&addr)
        .await
        .map_err(|e| format!("Failed to bind XMPP WebSocket on {addr}: {e}"))?;
    info!("[ProjectR-XMPP] Local XMPP WebSocket listening on ws://{addr}");

    loop {
        match listener.accept().await {
            Ok((stream, _)) => {
                let rx = tx.subscribe();
                let tx_clone = tx.clone();
                tokio::spawn(handle_xmpp_connection(
                    stream,
                    tx_clone,
                    rx,
                    allow_private_lan,
                    access_tokens.clone(),
                    chat_tx.clone(),
                    social.clone(),
                ));
            }
            Err(err) => {
                warn!("[ProjectR-XMPP] Accept error: {err}");
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{is_valid_xmpp_auth, XmppSessionToken};
    use std::collections::HashMap;

    #[test]
    fn accepts_a_registered_sasl_access_token() {
        let tokens = HashMap::from([(
            "projectr_token_test".to_string(),
            XmppSessionToken {
                account_id: "ProjectR_OfflineUser".to_string(),
                expires_at: i64::MAX,
            },
        )]);
        assert!(is_valid_xmpp_auth(
            Some("AFByb2plY3RSVXNlcgBwcm9qZWN0cl90b2tlbl90ZXN0"),
            &tokens
        ));
    }

    #[test]
    fn accepts_multi_client_account_matching_token() {
        // "\0carmiela\0tok_dev" base64 = "AGNhcm1pZWxhAHRva19kZXY="
        let tokens = HashMap::from([(
            "tok_dev".to_string(),
            XmppSessionToken {
                account_id: "carmiela".to_string(),
                expires_at: i64::MAX,
            },
        )]);
        assert!(is_valid_xmpp_auth(
            Some("AGNhcm1pZWxhAHRva19kZXY="),
            &tokens
        ));
    }

    #[test]
    fn rejects_unissued_tokens_and_spoofed_passwords() {
        let tokens = HashMap::new();
        assert!(!is_valid_xmpp_auth(
            Some("AGp1bmsAanVuay1wcm9qZWN0cl9vZmZsaW5lLWp1bms="),
            &tokens
        ));
        assert!(!is_valid_xmpp_auth(
            Some("AFByb2plY3RSVXNlcgBwcm9qZWN0cl90b2tlbl90ZXN0"),
            &tokens
        ));
    }

    #[test]
    fn rejects_expired_access_tokens() {
        let tokens = HashMap::from([(
            "projectr_token_test".to_string(),
            XmppSessionToken {
                account_id: "ProjectR_OfflineUser".to_string(),
                expires_at: 0,
            },
        )]);
        assert!(!is_valid_xmpp_auth(
            Some("AFByb2plY3RSVXNlcgBwcm9qZWN0cl90b2tlbl90ZXN0"),
            &tokens
        ));
    }
}
