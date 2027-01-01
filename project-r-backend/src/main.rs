mod banner_catalog;
mod catalog;
#[path = "catalog/unreleased_sync.rs"]
#[allow(dead_code)]
mod unreleased_sync;
mod connectors;
mod db;
mod friends;
mod legacy_importer;
mod lobby;
mod lobby_bot;
mod locker_checker;
mod mcp;
mod playlist_modes;
mod portal_sync;
mod security;
mod services;
mod shop_ai;
mod shop_snapshot;
mod stw;
mod stw_catalog_filter;
mod xmpp;
mod dataminer;
mod competitive;
mod exclusivity;

use axum::extract::{DefaultBodyLimit, Path, Query, State};
use axum::extract::ws::{Message as WsMessage, WebSocket, WebSocketUpgrade};
use axum::http::{header, HeaderMap, StatusCode};
use axum::response::IntoResponse;
use axum::routing::{delete, get, patch, post, put};
use axum::{Json, Router};
use chrono::Utc;
use db::VaultStore;
use project_r_shared::{
    constant_time_eq, extract_cosmetic_ids, generate_device_engine_ini, is_dev_privileged,
    is_private_lan_ipv4, is_supported_build_version, resolve_era_capability,
    season_num_from_version, serialize_actors_msgpack, supported_season_presets, AccountVault,
    AdminLockerCommand, FnggImportRequest, LockerRenderCategory, LockerRenderQuery, LockerRenderSort,
    RaikaSource, RaikaSyncRequest, RaikaSyncResponse,
    AdminModeToggleRequest, AdminSeasonRequest, CatalogFilterMode, CreativeIslandActorsPayload,
    CreativeIslandSlot, LauncherRemoteRequest, LauncherRemoteState, LockerV4Loadout,
    MatchRewardRequest, McpItem, McpProfileChange, McpProfileId, McpResponse, ProjectRConfig,
    ProgressionMode, PurchaseCatalogRequest, RefundMtxRequest, ShieldIntegrityReport, ShieldStatus,
    ShieldTelemetryEvent, TargetDevicePlatform, VariantSelection, CREATIVE_MAX_ISLAND_SLOTS,
    DEV_ROLE_LABEL, PROJECTR_V3_VERSION,
};
use serde::Deserialize;
use serde_json::json;
use sha2::Digest;
use std::collections::{BTreeMap, HashMap};
use std::io::Read;
use std::path::Path as StdPath;
use std::sync::{Arc, RwLock};
use tokio::sync::broadcast;
use tower_http::cors::CorsLayer;
use tracing::{error, info};
use uuid::Uuid;

#[derive(Clone, serde::Serialize, serde::Deserialize)]
struct ServerPoolEntry {
    match_id: String,
    playlist_id: String,
    udp_port: u16,
    account_id: String,
    status: String,
    pid: Option<u32>,
    created_at: String,
}

#[derive(Clone)]
struct AppState {
    config: ProjectRConfig,
    store: Arc<VaultStore>,
    xmpp_tx: broadcast::Sender<String>,
    xmpp_access_tokens: Arc<RwLock<HashMap<String, xmpp::XmppSessionToken>>>,
    parties: Arc<RwLock<HashMap<String, serde_json::Value>>>,
    server_pool: Arc<RwLock<HashMap<String, ServerPoolEntry>>>,
    active_build_version: Arc<RwLock<String>>,
    remote_launcher: Arc<RwLock<LauncherRemoteState>>,
    target_device: Arc<RwLock<TargetDevicePlatform>>,
    lan_host_ip: Arc<RwLock<String>>,
    dataminer: Arc<dataminer::DataminerEngine>,
    asset_resolver: Arc<services::asset_resolver::AssetResolverService>,
    fngg: Arc<connectors::fngg::FnggService>,
    lobby_bots: Arc<lobby_bot::LobbyBotManager>,
    social: Arc<RwLock<friends::SocialHub>>,
    raika: Arc<connectors::raika::RaikaApiClient>,
    locker_renderer: Arc<services::locker_renderer::LockerRenderService>,
}

fn verify_admin_header(headers: &HeaderMap) -> Result<(), (StatusCode, Json<serde_json::Value>)> {
    let expected = match std::env::var("PROJECTR_ADMIN_SECRET") {
        Ok(v) if !v.trim().is_empty() => v,
        _ => return Ok(()), // Loopback-only mode when no shared secret is configured.
    };
    let provided = headers
        .get("x-projectr-admin-secret")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("");
    if constant_time_eq(provided.as_bytes(), expected.as_bytes()) {
        Ok(())
    } else {
        Err(api_error(
            StatusCode::UNAUTHORIZED,
            "Missing or invalid X-ProjectR-Admin-Secret header.",
        ))
    }
}

/// The web portal / launcher use their local portal account ID (for example
/// `ProjectR_Offline_B5BD82F2`) or `ProjectR_Offline_Account`. The game logs in
/// to the backend's persisted primary account. Resolve those aliases so portal
/// locker cards, Raika imports and Fortnite.GG imports all hit the game account.
fn canonical_portal_account_id(state: &AppState, requested: &str) -> String {
    let clean = requested.trim();
    let primary = state.store.primary_account_id().to_string();
    if clean.is_empty()
        || matches!(
            clean,
            "ProjectR_OfflineUser" | "ProjectRUser" | "ProjectR_Offline_Account"
        )
    {
        return primary;
    }
    if clean.eq_ignore_ascii_case(&state.store.primary_account_id()) {
        return primary;
    }
    if let Ok(raw) = std::fs::read_to_string("ProjectR_Data/portal_vault.json") {
        if let Ok(value) = serde_json::from_str::<serde_json::Value>(&raw) {
            if let Some(id) = value.get("accountId").and_then(|v| v.as_str()) {
                if clean.eq_ignore_ascii_case(id.trim()) {
                    return primary;
                }
            }
        }
    }
    clean.to_string()
}

fn extract_client_version(headers: &HeaderMap, state: &AppState) -> String {
    if let Some(hdr) = headers.get("x-projectr-build").and_then(|v| v.to_str().ok()) {
        if is_supported_build_version(hdr) {
            return hdr.trim().to_string();
        }

    }
    if let Some(ua) = headers.get("user-agent").and_then(|v| v.to_str().ok()) {
        if let Some(idx) = ua.find("Release-") {
            let rest = &ua[idx + "Release-".len()..];
            let ver: String = rest
                .chars()
                .take_while(|c| c.is_ascii_digit() || *c == '.')
                .collect();
            if !ver.is_empty() && is_supported_build_version(&ver) {
                return ver;
            }
        }
    }
    state
        .active_build_version
        .read()
        .map(|g| g.clone())
        .unwrap_or_else(|_| state.config.project.build_version.clone())
}

fn issue_access_token(
    state: &AppState,
    account_id: &str,
) -> Result<(String, i64, String), String> {
    let token = format!("projectr_token_{}", Uuid::new_v4());
    let expires_at = Utc::now() + chrono::Duration::hours(8);
    let expires_at_unix = expires_at.timestamp();
    let mut tokens = state
        .xmpp_access_tokens
        .write()
        .map_err(|_| "XMPP access-token registry is unavailable".to_string())?;
    let now = Utc::now().timestamp();
    tokens.retain(|_, entry| entry.expires_at > now);
    while tokens.len() >= 5000 {
        let oldest_token = tokens
            .iter()
            .min_by_key(|(_, entry)| entry.expires_at)
            .map(|(token, _)| token.clone());
        if let Some(oldest_token) = oldest_token {
            tokens.remove(&oldest_token);
        } else {
            break;
        }
    }
    tokens.insert(
        token.clone(),
        xmpp::XmppSessionToken {
            account_id: account_id.to_string(),
            expires_at: expires_at_unix,
        },
    );
    Ok((token, expires_at_unix, expires_at.to_rfc3339()))
}

fn access_token_session(state: &AppState, token: &str) -> Option<xmpp::XmppSessionToken> {
    state
        .xmpp_access_tokens
        .read()
        .ok()?
        .get(token)
        .cloned()
        .filter(|entry| entry.expires_at > Utc::now().timestamp())
}

fn api_error(status: StatusCode, msg: impl Into<String>) -> (StatusCode, Json<serde_json::Value>) {
    (status, Json(json!({ "error": msg.into() })))
}

const RAIKA_MAX_RAW_JSON_BYTES: usize = 10 * 1024 * 1024;
const RAIKA_IMPORT_BODY_LIMIT: usize = 12 * 1024 * 1024;

fn raika_json_error(
    status: StatusCode,
    code: &str,
    message: impl Into<String>,
) -> axum::response::Response {
    (
        status,
        Json(json!({ "ok": false, "error": message.into(), "code": code })),
    )
        .into_response()
}

fn authorize_http_connector_import(
    state: &AppState,
    headers: &HeaderMap,
    account_id: &str,
) -> Result<(), axum::response::Response> {
    let admin_secret_configured = std::env::var("PROJECTR_ADMIN_SECRET")
        .ok()
        .filter(|v| !v.trim().is_empty())
        .is_some();
    if admin_secret_configured && verify_admin_header(headers).is_ok() {
        return Ok(());
    }
    let bearer = headers
        .get(header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .and_then(|raw| {
            let trimmed = raw.trim();
            trimmed
                .strip_prefix("Bearer ")
                .or_else(|| trimmed.strip_prefix("bearer "))
                .map(str::trim)
        })
        .filter(|t| !t.is_empty());
    let Some(session) = bearer.and_then(|token| access_token_session(state, token)) else {
        return Err(raika_json_error(
            StatusCode::UNAUTHORIZED,
            "authentication_required",
            "Authentication required. Use your linked account bearer token or an admin/bot-owner request.",
        ));
    };
    if session.account_id != account_id {
        return Err(raika_json_error(
            StatusCode::FORBIDDEN,
            "account_forbidden",
            "You can only import cosmetics into your own linked account.",
        ));
    }
    Ok(())
}

/// Prebuilt variant lookup for imports. Building this once avoids rebuilding the
/// preseeded catalog and reading the asset manifest for every imported item.
struct VariantResolver {
    seeded: HashMap<String, Vec<VariantSelection>>,
    manifest: HashMap<String, Vec<VariantSelection>>,
}

impl VariantResolver {
    fn from_state(state: &AppState) -> Self {
        let seeded = catalog::preseeded_cosmetic_catalog()
            .into_iter()
            .filter(|seed| !seed.variants.is_empty())
            .map(|seed| {
                let variants = seed
                    .variants
                    .into_iter()
                    .map(|(channel, active, tags)| VariantSelection {
                        channel: channel.to_string(),
                        active: active.to_string(),
                        owned: tags.into_iter().map(str::to_string).collect(),
                    })
                    .collect();
                (seed.template_id.trim().to_ascii_lowercase(), variants)
            })
            .collect();

        let mut manifest: HashMap<String, Vec<VariantSelection>> = HashMap::new();
        for entry in state.store.list_asset_manifest().unwrap_or_default() {
            let mut channel_order: Vec<String> = Vec::new();
            let mut grouped: HashMap<String, Vec<String>> = HashMap::new();
            for variant in entry.variants {
                let channel = variant.channel.trim();
                let tag = variant.tag.trim();
                if channel.is_empty() || tag.is_empty() {
                    continue;
                }
                if !grouped.contains_key(channel) {
                    channel_order.push(channel.to_string());
                }
                let tags = grouped.entry(channel.to_string()).or_default();
                if !tags.iter().any(|existing| existing == tag) {
                    tags.push(tag.to_string());
                }
            }
            let mut out = Vec::new();
            for channel in channel_order {
                let owned = grouped.remove(&channel).unwrap_or_default();
                if let Some(active) = owned.first().cloned() {
                    out.push(VariantSelection {
                        channel,
                        active,
                        owned,
                    });
                }
            }
            if !out.is_empty() {
                manifest.insert(entry.bare_id.trim().to_ascii_lowercase(), out);
            }
        }
        Self { seeded, manifest }
    }

    fn resolve(&self, template_id: &str) -> Vec<VariantSelection> {
        if crate::exclusivity::is_removed(template_id) {
            return Vec::new();
        }
        if let Some(locked) = crate::exclusivity::locked_variants(template_id) {
            return locked;
        }
        let key = template_id.trim().to_ascii_lowercase();
        if let Some(found) = self.seeded.get(&key) {
            return found.clone();
        }
        let bare = template_id
            .split(':')
            .last()
            .unwrap_or(template_id)
            .trim()
            .to_ascii_lowercase();
        self.manifest.get(&bare).cloned().unwrap_or_default()
    }
}

async fn import_raika_impl(
    state: Arc<AppState>,
    account_id: String,
    req: RaikaSyncRequest,
) -> axum::response::Response {
    let account_id = canonical_portal_account_id(&state, account_id.trim());
    if !friends::valid_account_id(&account_id) {
        return raika_json_error(
            StatusCode::BAD_REQUEST,
            "invalid_account_id",
            "Invalid account_id.",
        );
    }
    if let Some(build) = req
        .target_build
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        if !is_supported_build_version(build) {
            return raika_json_error(
                StatusCode::BAD_REQUEST,
                "unsupported_build",
                format!("Unsupported target_build `{build}`."),
            );
        }
    }

    let (extracted, source_used, raika_images): (Vec<String>, &'static str, std::collections::HashMap<String, String>) = match &req.source {
        RaikaSource::RawJson { payload } => {
            let byte_len = match serde_json::to_vec(payload) {
                Ok(bytes) => bytes.len(),
                Err(_) => {
                    return raika_json_error(
                        StatusCode::BAD_REQUEST,
                        "invalid_payload",
                        "RawJson payload could not be serialized.",
                    )
                }
            };
            if byte_len > RAIKA_MAX_RAW_JSON_BYTES {
                return raika_json_error(
                    StatusCode::PAYLOAD_TOO_LARGE,
                    "payload_too_large",
                    "RawJson payload exceeds the 10 MB limit.",
                );
            }
            (
                extract_cosmetic_ids(payload),
                "raw_json",
                connectors::raika::extract_raika_image_urls(payload),
            )
        }
        RaikaSource::ApiLookup {
            query,
            authorization_code,
        } => {
            let query = query.trim();
            let auth_code = authorization_code
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty());
            // Official Raika flow: blank query creates a one-time OAuth check;
            // a `chk_...` query resumes polling that check. The API does not
            // accept usernames or raw Epic authorization codes.
            match state.raika.lookup_with_images(query, auth_code, req.images.as_ref()).await {
                Ok(connectors::raika::RaikaLookupOutcome::Import(payload)) => (
                    extract_cosmetic_ids(&payload),
                    "raika_api",
                    connectors::raika::extract_raika_image_urls(&payload),
                ),
                Ok(connectors::raika::RaikaLookupOutcome::PendingAuth {
                    check_id,
                    auth_url,
                    auth_expires_at,
                    status,
                }) => {
                    return (
                        StatusCode::ACCEPTED,
                        Json(json!({
                            "ok": true,
                            "status": "authorization_required",
                            "raika_status": status,
                            "check_id": check_id,
                            "auth_url": auth_url,
                            "auth_expires_at": auth_expires_at,
                            "message": "Raika requires Epic authorization. Open auth_url, approve the check, then import again with the check ID (chk_...).",
                            "source_used": "raika_api",
                        })),
                    )
                        .into_response();
                }
                Err(err) => return err.into_response(),
            }
        }
    };

    let variants = VariantResolver::from_state(&state);
    let mut outcome: Option<connectors::raika::RaikaApplyOutcome> = None;
    let apply_result = state.store.mutate_account(&account_id, |vault| {
        let result = connectors::raika::apply_import_to_vault(
            vault,
            extracted.clone(),
            &req,
            |tid| variants.resolve(tid),
        );
        match result {
            Ok(done) => {
                outcome = Some(done);
                Ok(())
            }
            Err(err) => Err(err),
        }
    });
    if let Err(err) = apply_result {
        return raika_json_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "raika_import_failed",
            format!("Failed to apply Raika import: {err}"),
        );
    }
    let Some(outcome) = outcome else {
        return raika_json_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "raika_import_failed",
            "Raika import completed without a result.",
        );
    };

    let stanza = xmpp::build_profile_updated_stanza(
        &account_id,
        "athena",
        outcome.profile_revision.max(0) as u64,
        "RaikaImport",
    );
    let _ = state.xmpp_tx.send(stanza);

    let response = RaikaSyncResponse {
        account_id,
        source_used: source_used.to_string(),
        imported_count: outcome.imported_count,
        duplicate_count: outcome.duplicate_count,
        skipped_incompatible_count: outcome.skipped_incompatible_count,
        profile_revision: outcome.profile_revision,
        category_breakdown: outcome.category_breakdown,
        images: raika_images,
    };
    (StatusCode::OK, Json(response)).into_response()
}

async fn import_fngg_impl(
    state: Arc<AppState>,
    account_id: String,
    req: FnggImportRequest,
) -> axum::response::Response {
    let account_id = canonical_portal_account_id(&state, account_id.trim());
    if !friends::valid_account_id(&account_id) {
        return raika_json_error(
            StatusCode::BAD_REQUEST,
            "invalid_account_id",
            "Invalid account_id.",
        );
    }
    if let Some(build) = req
        .target_build
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        if !is_supported_build_version(build) {
            return raika_json_error(
                StatusCode::BAD_REQUEST,
                "unsupported_build",
                format!("Unsupported target_build `{build}`."),
            );
        }
    }

    let manifest = state.store.list_asset_manifest().unwrap_or_default();
    let tables = state.fngg.lookup_tables_local(&manifest);
    let extracted = match connectors::fngg::extract_fngg_template_ids(&req, &tables) {
        Ok(ids) => ids,
        Err(local_err) if local_err.contains("mapped to Project R") => {
            // Cache miss: refresh the Fortnite.GG item map + Fortnite-API
            // slug mapping once (bounded by connector HTTP timeouts), then retry.
            let refreshed = state.fngg.lookup_tables_refresh(&manifest).await;
            match connectors::fngg::extract_fngg_template_ids(&req, &refreshed) {
                Ok(ids) => ids,
                Err(err) => {
                    return raika_json_error(StatusCode::BAD_REQUEST, "fngg_bad_request", err);
                }
            }
        }
        Err(err) => {
            let (status, code) = if err.contains("5 MB") {
                (StatusCode::PAYLOAD_TOO_LARGE, "payload_too_large")
            } else {
                (StatusCode::BAD_REQUEST, "fngg_bad_request")
            };
            return raika_json_error(status, code, err);
        }
    };

    let variants = VariantResolver::from_state(&state);
    let mut outcome: Option<connectors::fngg::FnggImportApplyOutcome> = None;
    let apply_result = state.store.mutate_account(&account_id, |vault| {
        let result = connectors::fngg::apply_fngg_import_to_vault(
            vault,
            extracted.clone(),
            &req,
            |tid| variants.resolve(tid),
        );
        match result {
            Ok(done) => {
                outcome = Some(done);
                Ok(())
            }
            Err(err) => Err(err),
        }
    });
    if let Err(err) = apply_result {
        return raika_json_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "fngg_import_failed",
            format!("Failed to apply Fortnite.GG import: {err}"),
        );
    }
    let Some(outcome) = outcome else {
        return raika_json_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "fngg_import_failed",
            "Fortnite.GG import completed without a result.",
        );
    };

    let stanza = xmpp::build_profile_updated_stanza(
        &account_id,
        "athena",
        outcome.profile_revision.max(0) as u64,
        "FnggImport",
    );
    let _ = state.xmpp_tx.send(stanza);

    let source_used = match &req.source {
        project_r_shared::FnggImportSource::LockerUrl { .. } => "locker_url",
        project_r_shared::FnggImportSource::FnggJson { .. } => "fngg_json",
        project_r_shared::FnggImportSource::CosmeticIds { .. } => "cosmetic_ids",
    };
    (
        StatusCode::OK,
        Json(json!({
            "ok": true,
            "account_id": account_id,
            "source_used": source_used,
            "imported_count": outcome.imported_count,
            "duplicate_count": outcome.duplicate_count,
            "skipped_incompatible_count": outcome.skipped_incompatible_count,
            "profile_revision": outcome.profile_revision,
            "category_breakdown": outcome.category_breakdown,
        })),
    )
        .into_response()
}

async fn import_fngg_http(
    State(state): State<Arc<AppState>>,
    Path(account_id): Path<String>,
    headers: HeaderMap,
    Json(req): Json<FnggImportRequest>,
) -> axum::response::Response {
    let clean_id = account_id.trim().to_string();
    if !friends::valid_account_id(&clean_id) {
        return raika_json_error(
            StatusCode::BAD_REQUEST,
            "invalid_account_id",
            "Invalid account_id.",
        );
    }
    if let Err(resp) = authorize_http_connector_import(&state, &headers, &clean_id) {
        return resp;
    }
    import_fngg_impl(state, clean_id, req).await
}

async fn import_fngg_admin(
    State(state): State<Arc<AppState>>,
    Path(account_id): Path<String>,
    headers: HeaderMap,
    Json(req): Json<FnggImportRequest>,
) -> axum::response::Response {
    if let Err(err) = verify_admin_header(&headers) {
        return err.into_response();
    }
    import_fngg_impl(state, account_id, req).await
}

async fn project_fngg_export_get(
    Path(account_id): Path<String>,
    State(state): State<Arc<AppState>>,
) -> axum::response::Response {
    let clean_id = account_id.trim();
    if clean_id.is_empty() || !friends::valid_account_id(clean_id) {
        return raika_json_error(
            StatusCode::BAD_REQUEST,
            "invalid_account_id",
            "Invalid account_id.",
        );
    }
    let resolved_id = canonical_portal_account_id(&state, clean_id);
    let vault = match state.store.get_or_create_account(&resolved_id, &resolved_id) {
        Ok(v) => v,
        Err(e) => {
            return raika_json_error(
                StatusCode::NOT_FOUND,
                "account_not_found",
                format!("Account not found: {e}"),
            )
        }
    };
    let vault = connectors::fngg::merged_vault_with_portal_locker(&vault);
    let allowlist = connectors::fngg::load_fngg_export_allowlist();
    let map = state.fngg.item_map_local();
    match connectors::fngg::build_fngg_export_response(&vault, &map, allowlist.as_ref()) {
        Ok(export) => (StatusCode::OK, Json(export)).into_response(),
        Err(e) => raika_json_error(StatusCode::INTERNAL_SERVER_ERROR, "fngg_export_failed", e),
    }
}

fn query_bool(params: &HashMap<String, String>, key: &str, default: bool) -> bool {
    match params.get(key).map(|v| v.trim().to_ascii_lowercase()) {
        Some(v) if matches!(v.as_str(), "0" | "false" | "no" | "off") => false,
        Some(v) if matches!(v.as_str(), "1" | "true" | "yes" | "on") => true,
        Some(_) => default,
        None => default,
    }
}

async fn project_locker_image_get(
    Path(account_id): Path<String>,
    Query(params): Query<HashMap<String, String>>,
    State(state): State<Arc<AppState>>,
) -> axum::response::Response {
    let clean_id = account_id.trim();
    if clean_id.is_empty() || !friends::valid_account_id(clean_id) {
        return raika_json_error(
            StatusCode::BAD_REQUEST,
            "invalid_account_id",
            "Invalid account_id.",
        );
    }
    let exclude_sprays = query_bool(&params, "exclude_sprays_emojis", true);
    let category = match LockerRenderCategory::from_query(
        params
            .get("category")
            .or_else(|| params.get("section"))
            .map(String::as_str),
        exclude_sprays,
    ) {
        Ok(c) => c,
        Err(e) => return raika_json_error(StatusCode::BAD_REQUEST, "invalid_category", e),
    };
    let sort_by = match LockerRenderSort::from_query(
        params
            .get("sort_by")
            .or_else(|| params.get("sort"))
            .map(String::as_str),
    ) {
        Ok(s) => s,
        Err(e) => return raika_json_error(StatusCode::BAD_REQUEST, "invalid_sort", e),
    };
    let columns = match params.get("columns").map(|v| v.trim()) {
        Some(raw) if !raw.is_empty() => match raw.parse::<u32>() {
            Ok(c) if (1..=24).contains(&c) => Some(c),
            _ => {
                return raika_json_error(
                    StatusCode::BAD_REQUEST,
                    "invalid_columns",
                    "columns must be an integer between 1 and 24.",
                )
            }
        },
        _ => None,
    };
    let target_build = params
        .get("target_build")
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    if let Some(ref build) = target_build {
        if !is_supported_build_version(build) {
            return raika_json_error(
                StatusCode::BAD_REQUEST,
                "unsupported_build",
                format!("Unsupported target_build `{build}`."),
            );
        }
    }
    let page = match params.get("page").map(|s| s.trim()) {
        Some(raw) if !raw.is_empty() => match raw.parse::<u32>() {
            Ok(p) if (1..=100_000).contains(&p) => Some(p),
            _ => {
                return raika_json_error(
                    StatusCode::BAD_REQUEST,
                    "invalid_page",
                    "page must be an integer between 1 and 100000.",
                )
            }
        },
        _ => None,
    };
    let query = LockerRenderQuery {
        category,
        columns,
        sort_by,
        show_names: query_bool(&params, "show_names", true),
        show_season_badges: query_bool(&params, "show_season_badges", true),
        show_variant_counts: query_bool(&params, "show_variant_counts", true),
        target_build,
        page,
    };

    let resolved_id = canonical_portal_account_id(&state, clean_id);
    let vault = match state.store.get_or_create_account(&resolved_id, &resolved_id) {
        Ok(v) => v,
        Err(e) => {
            return raika_json_error(
                StatusCode::NOT_FOUND,
                "account_not_found",
                format!("Account not found: {e}"),
            )
        }
    };
    let vault = connectors::fngg::merged_vault_with_portal_locker(&vault);
    match state
        .locker_renderer
        .render_from_vault(&vault, &state.store, &state.config, &query)
        .await
    {
        Ok(rendered) => {
            let mut response = axum::response::Response::new(axum::body::Body::from(rendered.png));
            let headers_mut = response.headers_mut();
            headers_mut.insert(
                header::CONTENT_TYPE,
                axum::http::HeaderValue::from_static("image/png"),
            );
            headers_mut.insert(
                header::CACHE_CONTROL,
                axum::http::HeaderValue::from_static("no-store"),
            );
            for (name, value) in [
                ("x-locker-total-items", rendered.total_matches.to_string()),
                ("x-locker-page", rendered.page.to_string()),
                ("x-locker-page-size", rendered.page_size.to_string()),
                ("x-locker-total-pages", rendered.total_pages.to_string()),
            ] {
                if let Ok(header_value) = axum::http::HeaderValue::from_str(&value) {
                    headers_mut.insert(axum::http::header::HeaderName::from_static(name), header_value);
                }
            }
            response
        }
        Err(e) => raika_json_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "locker_render_failed",
            e,
        ),
    }
}

async fn import_raika_http(
    State(state): State<Arc<AppState>>,
    Path(account_id): Path<String>,
    headers: HeaderMap,
    Json(req): Json<RaikaSyncRequest>,
) -> axum::response::Response {
    let clean_id = account_id.trim().to_string();
    if !friends::valid_account_id(&clean_id) {
        return raika_json_error(
            StatusCode::BAD_REQUEST,
            "invalid_account_id",
            "Invalid account_id.",
        );
    }
    if let Err(resp) = authorize_http_connector_import(&state, &headers, &clean_id) {
        return resp;
    }
    import_raika_impl(state, clean_id, req).await
}

async fn import_raika_admin(
    State(state): State<Arc<AppState>>,
    Path(account_id): Path<String>,
    headers: HeaderMap,
    Json(req): Json<RaikaSyncRequest>,
) -> axum::response::Response {
    if let Err(err) = verify_admin_header(&headers) {
        return err.into_response();
    }
    import_raika_impl(state, account_id, req).await
}

async fn raika_status(State(state): State<Arc<AppState>>) -> Json<serde_json::Value> {
    let configured = state.raika.is_configured();
    Json(json!({
        "ok": true,
        "configured": configured,
        "api_key_configured": configured,
        "base_url": state.raika.base_url(),
        "check_endpoint": state.config.raika_check_endpoint,
        "auth_header": state.raika.auth_header_mode(),
        "docs_url": "https://api.raika.gg/docs",
        "flow": "oauth_check",
    }))
}

async fn admin_raika_status(
    headers: HeaderMap,
    State(state): State<Arc<AppState>>,
) -> axum::response::Response {
    if let Err(err) = verify_admin_header(&headers) {
        return err.into_response();
    }
    raika_status(State(state)).await.into_response()
}

async fn health(State(state): State<Arc<AppState>>) -> impl IntoResponse {
    let active_ver = state
        .active_build_version
        .read()
        .map(|g| g.clone())
        .unwrap_or_else(|_| state.config.project.build_version.clone());
    let target_device = state
        .target_device
        .read()
        .map(|g| *g)
        .unwrap_or(state.config.platform.target_device);
    let advertised = effective_advertised_host(&state);
    Json(json!({
        "status": "ok",
        "project": state.config.project.name,
        "version": active_ver,
        "supported_range": state.config.project.supported_version_range,
        "engine": state.config.project.engine_version,
        "bind": state.config.bind_host(),
        "advertised_host": advertised,
        "target_device": target_device,
        "lan_bridge_enabled": state.config.platform.lan_bridge_enabled || target_device.requires_lan_bridge(),
        "ports": {
            "http_eos": state.config.network.http_eos_port,
            "xmpp_ws": state.config.network.xmpp_ws_port,
            "admin_api": state.config.network.admin_api_port,
            "gameserver_udp": state.config.network.gameserver_udp_port,
            "net_tick_rate": state.config.network.net_tick_rate
        }
    }))
}

fn effective_advertised_host(state: &AppState) -> String {
    let target = state
        .target_device
        .read()
        .map(|g| *g)
        .unwrap_or(state.config.platform.target_device);
    let lan_enabled = state.config.platform.lan_bridge_enabled || target.requires_lan_bridge();
    if lan_enabled {
        if let Ok(ip) = state.lan_host_ip.read() {
            if is_private_lan_ipv4(&ip) {
                return ip.trim().to_string();
            }
        }
        return state.config.advertised_host().to_string();
    }
    "127.0.0.1".to_string()
}

async fn version_check(
    headers: HeaderMap,
    Query(query): Query<HashMap<String, String>>,
    State(state): State<Arc<AppState>>,
) -> impl IntoResponse {
    let req_ver = query
        .get("version")
        .cloned()
        .unwrap_or_else(|| extract_client_version(&headers, &state));
    let supported = is_supported_build_version(&req_ver);
    Json(json!({
        "type": if supported { "NO_UPDATE" } else { "UNSUPPORTED_BUILD_VERSION" },
        "version": req_ver,
        "minSupportedVersion": "OT1",
        "maxSupportedVersion": "44.10",
        "supported": supported,
        "edition": state.config.project.edition
    }))
}

async fn lightswitch_status() -> impl IntoResponse {
    Json(json!([{
        "serviceInstanceId": "fortnite",
        "status": "UP",
        "message": "Fortnite",
        "maintenanceUri": null,
        "overrideCatalogIds": ["a7f138b2e51945ffbfdacc1af7ef4121"],
        "allowedActions": ["PLAY", "DOWNLOAD"],
        "banned": false
    }]))
}

async fn datarouter_stub() -> impl IntoResponse {
    StatusCode::NO_CONTENT
}

async fn oauth_token(
    Query(query): Query<HashMap<String, String>>,
    State(state): State<Arc<AppState>>,
) -> axum::response::Response {
    let primary_id = state.store.primary_account_id().to_string();
    let primary_display = state.store.primary_display_name().to_string();
    let requested_raw = query
        .get("username")
        .or_else(|| query.get("account_id"))
        .map(|s| s.trim())
        .filter(|s| {
            !s.is_empty()
                && s.len() <= 64
                && s.bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-' || b == b'.')
        })
        .unwrap_or(primary_id.as_str());
    let requested = if matches!(requested_raw, "ProjectR_OfflineUser" | "ProjectRUser") {
        primary_id.clone()
    } else {
        requested_raw.to_string()
    };
    let display = if requested == primary_id {
        primary_display.clone()
    } else {
        requested.clone()
    };
    let vault = state
        .store
        .get_or_create_account(&requested, &display)
        .unwrap_or_else(|_| {
            catalog::build_default_vault(
                &requested,
                &display,
                state.config.project.progression_mode,
                state.config.economy.starting_vbucks,
                state.config.economy.starting_return_tickets,
            )
        });

    if let Ok(mut hub) = state.social.write() {
        hub.note_name(&vault.account_id, &vault.display_name);
        hub.heartbeat(&vault.account_id, "oauth");
        let _ = hub.save(&state.store);
    }

    let (access_token, expires_at_unix, expires_at) = match issue_access_token(&state, &vault.account_id) {
        Ok(token) => token,
        Err(err) => {
            error!("[ProjectR-Backend] Failed to issue OAuth token: {err}");
            return api_error(StatusCode::INTERNAL_SERVER_ERROR, "Token service unavailable").into_response();
        }
    };

    let client_id = if state.config.discord.client_id.trim().is_empty() {
        "projectr_client".to_string()
    } else {
        state.config.discord.client_id.clone()
    };
    let dev_privileged = is_dev_privileged(&vault.account_id, query.get("discord_id").map(String::as_str));

    Json(json!({
        "access_token": access_token,
        "expires_in": expires_at_unix.saturating_sub(Utc::now().timestamp()),
        "expires_at": expires_at,
        "token_type": "bearer",
        "refresh_token": format!("projectr_refresh_{}", Uuid::new_v4()),
        "refresh_expires": 115200,
        "account_id": vault.account_id,
        "client_id": client_id,
        "internal_client": true,
        "displayName": vault.display_name,
        "devRole": if dev_privileged { Some(DEV_ROLE_LABEL) } else { None },
        "app": "fortnite",
        "in_app_id": vault.account_id
    })).into_response()
}

async fn account_info(Path(account_id): Path<String>, State(state): State<Arc<AppState>>) -> impl IntoResponse {
    match state.store.get_or_create_account(&account_id, state.store.primary_display_name()) {
        Ok(vault) => (
            StatusCode::OK,
            Json(json!({
                "id": vault.account_id,
                "displayName": vault.display_name,
                "externalAuths": {},
                "progressionMode": vault.progression_mode,
                "vbucks": vault.vbucks,
                "stwPowerLevel": vault.stw_power_level
            })),
        ),
        Err(e) => api_error(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

async fn content_pages(State(state): State<Arc<AppState>>) -> impl IntoResponse {
    let active_ver = state
        .active_build_version
        .read()
        .map(|g| g.clone())
        .unwrap_or_else(|_| state.config.project.build_version.clone());
    let season_num = season_num_from_version(&active_ver);
    let lobby_stage = format!("season{season_num}");

    Json(json!({
        "_title": "fortnite-game",
        "_activeDate": Utc::now(),
        "dynamicbackgrounds": {
            "_title": "dynamicbackgrounds",
            "backgrounds": {
                "backgrounds": [{
                    "stage": lobby_stage,
                    "_type": "DynamicBackground",
                    "key": "lobby"
                }]
            }
        },
        "playlistinformation": {
            "_title": "playlistinformation",
            "playlist_info": {
                "playlists": [
                    { "image": "", "playlist_name": "Playlist_DefaultSolo", "hidden": false, "violator": "", "_type": "FortPlaylistInfo" },
                    { "image": "", "playlist_name": "Playlist_DefaultDuo", "hidden": false, "violator": "", "_type": "FortPlaylistInfo" },
                    { "image": "", "playlist_name": "Playlist_DefaultTrio", "hidden": false, "violator": "", "_type": "FortPlaylistInfo" },
                    { "image": "", "playlist_name": "Playlist_DefaultSquad", "hidden": false, "violator": "", "_type": "FortPlaylistInfo" },
                    { "image": "", "playlist_name": "Playlist_NoBuildBR_Solo", "hidden": false, "violator": "", "_type": "FortPlaylistInfo" },
                    { "image": "", "playlist_name": "Playlist_NoBuildBR_Duo", "hidden": false, "violator": "", "_type": "FortPlaylistInfo" },
                    { "image": "", "playlist_name": "Playlist_NoBuildBR_Squad", "hidden": false, "violator": "", "_type": "FortPlaylistInfo" },
                    { "image": "", "playlist_name": "Playlist_BlastBerry_Solo", "hidden": false, "violator": "", "_type": "FortPlaylistInfo" },
                    { "image": "", "playlist_name": "Playlist_BlastBerry_Squads", "hidden": false, "violator": "", "_type": "FortPlaylistInfo" },
                    { "image": "", "playlist_name": "Playlist_OG_Solo", "hidden": false, "violator": "", "_type": "FortPlaylistInfo" },
                    { "image": "", "playlist_name": "Playlist_ShowdownAlt_Solo", "hidden": false, "violator": "", "_type": "FortPlaylistInfo" },
                    { "image": "", "playlist_name": "Playlist_Campaign_TwinePeaks", "hidden": false, "violator": "", "_type": "FortPlaylistInfo" },
                    { "image": "", "playlist_name": "Playlist_LEGO_Odyssey", "hidden": false, "violator": "", "_type": "FortPlaylistInfo" },
                    { "image": "", "playlist_name": "Playlist_LEGO_BrickLife", "hidden": false, "violator": "", "_type": "FortPlaylistInfo" },
                    { "image": "", "playlist_name": "Playlist_FestivalMainStage", "hidden": false, "violator": "", "_type": "FortPlaylistInfo" },
                    { "image": "", "playlist_name": "Playlist_FestivalJamStage", "hidden": false, "violator": "", "_type": "FortPlaylistInfo" },
                    { "image": "", "playlist_name": "Playlist_PlaygroundV2", "hidden": false, "violator": "", "_type": "FortPlaylistInfo" },
                    { "image": "", "playlist_name": "Playlist_Papaya", "hidden": false, "violator": "", "_type": "FortPlaylistInfo" },
                    { "image": "", "playlist_name": "Playlist_Ballistic", "hidden": false, "violator": "", "_type": "FortPlaylistInfo" },
                    { "image": "", "playlist_name": "Playlist_DelMar", "hidden": false, "violator": "", "_type": "FortPlaylistInfo" },
                    { "image": "", "playlist_name": "Playlist_PilgrimBattle", "hidden": false, "violator": "", "_type": "FortPlaylistInfo" }
                ]
            }
        },
        "emergencynotice": {
            "news": {
                "messages": []
            }
        },
        "emergencynoticev2": {
            "emergencynotices": {
                "emergencynotices": []
            }
        },
        "subgameinfo": {
            "battleroyale": {
                "color": "0b132b",
                "description": "Drop in, loot up, and outlast everyone else.",
                "subgame": "battleroyale",
                "standardMessageLine1": "Fortnite",
                "title": "Battle Royale"
            },
            "savetheworld": {
                "color": "1c2541",
                "description": "Team up to fight the Storm and save the world.",
                "subgame": "savetheworld",
                "standardMessageLine1": "Fortnite",
                "title": "Save the World"
            },
            "creative": {
                "color": "3a506b",
                "description": "Build, create, and play with your friends.",
                "subgame": "creative",
                "standardMessageLine1": "Fortnite",
                "title": "Creative"
            }
        },
        "subgameselectdata": {
            "saveTheWorldUnowned": { "message": { "title": "Save the World", "body": "" } },
            "saveTheWorld": { "message": { "title": "Save the World", "body": "" } },
            "battleRoyale": { "message": { "title": "Battle Royale", "body": "" } },
            "creative": { "message": { "title": "Creative", "body": "" } }
        },
        "battleroyalenews": {
            "_title": "battleroyalenews",
            "_templateName": "FortniteGameMOTD",
            "_locale": "en-US",
            "_noIndex": false,
            "alwaysShow": false,
            "news": {
                "_type": "Battle Royale News",
                "motds": [
                    {
                        "id": "c7fe09441558b6eea60f3cd6eb3a0de8",
                        "entryType": "Website",
                        "title": "A New Era Begins Now",
                        "tabTitle": "A New Era Begins Now",
                        "body": "Explore an uncharted Continent, win a match to become an Infinite and carry the winning loadout into an active match! Wield powerful new loot, try the limited-time Battle Royale First-Person game mode, and more.",
                        "image": "https://cdn-live.prm.ol.epicgames.com/prod/20e7db2fc24a49e09079d42083dd7357.jpeg?width=1920&height=1080&aspect=fill",
                        "tileImage": "https://cdn-live.prm.ol.epicgames.com/prod/b2a6c9e75587495685ccb8002880e321.jpeg?width=720&height=400&aspect=fill",
                        "videoMute": false,
                        "videoLoop": false,
                        "videoStreamingEnabled": false,
                        "hidden": false,
                        "sortingPriority": 100,
                        "_type": "CommonUI Simple Message MOTD"
                    },
                    {
                        "id": "63c061c506b1f1494b15a67ffe196ddb",
                        "entryType": "Website",
                        "title": "Open Four Presents for Snaffle",
                        "tabTitle": "Open Four Presents for Snaffle",
                        "body": "'Tis the season for Snaffle! Open four presents in the Winterfest cabin to unlock the Snaffle Outfit.",
                        "image": "https://cdn-live.prm.ol.epicgames.com/prod/421531cbdab34cafa4d4d7e6a7ee811a.jpeg?width=1920&height=1080&aspect=fill",
                        "tileImage": "https://cdn-live.prm.ol.epicgames.com/prod/5b2790ed06eb47228920989176ed7d24.jpeg?width=720&height=400&aspect=fill",
                        "videoMute": false,
                        "videoLoop": false,
                        "videoStreamingEnabled": false,
                        "hidden": false,
                        "sortingPriority": 90,
                        "_type": "CommonUI Simple Message MOTD"
                    },
                    {
                        "id": "1952bc392251df6bfa3f10466c14d54a",
                        "entryType": "Website",
                        "title": "Win to Become an Infinite",
                        "tabTitle": "Win to Become an Infinite",
                        "body": "Welcome to the next era! Lock in a Victory to become an Infinite, then invade an ongoing match with the same loadout and slightly increased shields. Every win raises the Infinite level, and taking a break between matches is always okay: the Run picks up right where it left off.",
                        "image": "https://cdn-live.prm.ol.epicgames.com/prod/02ced78f1743417cb147e8d847ee03ce.jpeg?width=1920&height=1080&aspect=fill",
                        "tileImage": "https://cdn-live.prm.ol.epicgames.com/prod/34d64c9e4c924d02b6e5c79f1cd43e75.jpeg?width=720&height=400&aspect=fill",
                        "videoMute": false,
                        "videoLoop": false,
                        "videoStreamingEnabled": false,
                        "hidden": false,
                        "sortingPriority": 80,
                        "_type": "CommonUI Simple Message MOTD"
                    },
                    {
                        "id": "a01d6cca219957187e1cef5aad0fc6cf",
                        "entryType": "Website",
                        "title": "Stand with Doctor Doom or the Avengers",
                        "tabTitle": "Stand with Doctor Doom or the Avengers",
                        "body": "The showdown between the Avengers and Doctor Doom has begun in Reload! Pick a faction, claim faction loot, and explore the X-Mansion, Castle Doom, and Bigtown City.",
                        "image": "https://cdn-live.prm.ol.epicgames.com/prod/d46e313a40354bd58930c5d0ba4c9835.jpeg?width=1920&height=1080&aspect=fill",
                        "tileImage": "https://cdn-live.prm.ol.epicgames.com/prod/8efda5f3f83e43318fa17ea89a5aec10.jpeg?width=720&height=400&aspect=fill",
                        "videoMute": false,
                        "videoLoop": false,
                        "videoStreamingEnabled": false,
                        "hidden": false,
                        "sortingPriority": 70,
                        "_type": "CommonUI Simple Message MOTD"
                    },
                    {
                        "id": "c85888de9daa194a96f89812ce4a3bf2",
                        "entryType": "Website",
                        "title": "Doctor Doom Outfit",
                        "tabTitle": "Doctor Doom Outfit",
                        "body": "None shall stand above Doom! The Doctor Doom Outfit is back in the Item Shop.",
                        "image": "https://cdn-live.prm.ol.epicgames.com/prod/e21824a2d79f449480a47192a7bf9c13.jpeg?width=1920&height=1080&aspect=fill",
                        "tileImage": "https://cdn-live.prm.ol.epicgames.com/prod/90579a04c399496394bdce62afa7f09e.jpeg?width=720&height=400&aspect=fill",
                        "videoMute": false,
                        "videoLoop": false,
                        "videoStreamingEnabled": false,
                        "hidden": false,
                        "sortingPriority": 60,
                        "_type": "CommonUI Simple Message MOTD"
                    }
                ],
                "messages": [{
                    "image": "https://cdn2.unrealengine.com/Fortnite/fortnite-game/battleroyalenews/v42/BR04_MOTD_Shield-1024x512-75eacc957ecc88e76693143b6256ba06159efb76.jpg",
                    "hidden": false,
                    "messagetype": "normal",
                    "title": "Keep Your Account Secure",
                    "body": "Avoid scam sites offering free V-Bucks. Epic will never ask for your password. Enable Two-Factor Authentication to help stay secure!",
                    "spotlight": false,
                    "_type": "CommonUI Simple Message Base"
                }],
                "platform_motds": []
            }
        },
        "battleroyalenewsv2": {
            "_title": "battleroyalenewsv2",
            "_templateName": "FortniteGameMOTD",
            "_locale": "en-US",
            "news": { "motds": [], "_type": "Battle Royale News v2" }
        },
        "savetheworldnews": {
            "_title": "SaveTheWorldNews",
            "_templateName": "FortniteGameMOTD",
            "_locale": "en-US",
            "alwaysShow": false,
            "news": {
                "_type": "Save The World News",
                "messages": [{
                    "image": "https://cdn2.unrealengine.com/Fortnite/fortnite-game/savetheworldnews/StW05_MOTD-1024x512_AntiScam-1024x512-1371b58ec57f89e3e6a5946f4f5b6ad5620edabe.jpg",
                    "hidden": false,
                    "title": "Message of the day update",
                    "body": "Commanders, we've moved the Save the World message of the day to appear when you first log into Fortnite!",
                    "spotlight": false,
                    "_type": "CommonUI Simple Message Base"
                }]
            }
        },
        "creativenews": {
            "_title": "Creativenews",
            "_templateName": "FortniteGameMOTD",
            "_locale": "en-US",
            "_noIndex": false,
            "alwaysShow": false,
            "news": {
                "_type": "Battle Royale News",
                "motds": [],
                "messages": [{
                    "image": "https://cdn2.unrealengine.com/Fortnite/fortnite-game/battleroyalenews/v42/BR04_MOTD_Shield-1024x512-75eacc957ecc88e76693143b6256ba06159efb76.jpg",
                    "hidden": false,
                    "messagetype": "normal",
                    "title": "Keep Your Account Secure",
                    "body": "Avoid scam sites offering free V-Bucks. Epic will never ask for your password. Enable Two-Factor Authentication to help stay secure!",
                    "spotlight": false,
                    "_type": "CommonUI Simple Message Base"
                }],
                "platform_motds": []
            }
        },
        "creativenewsv2": {
            "_title": "Creativenewsv2",
            "_templateName": "FortniteGameMOTD",
            "_locale": "en-US",
            "news": { "motds": [], "_type": "Battle Royale News v2" }
        }
    }))
}

async fn cloudstorage_system() -> impl IntoResponse {
    Json(json!([]))
}

async fn get_or_refresh_shop(state: &AppState, vault: &AccountVault) -> Result<project_r_shared::ShopAiCatalog, String> {
    if let Some(existing) = state.store.load_shop_catalog()? {
        if existing.expires_at > Utc::now() {
            return Ok(existing);
        }
    }
    let fresh = shop_ai::generate_shop_rotation(&state.config, vault);
    state.store.save_shop_catalog(&fresh)?;
    Ok(fresh)
}

fn enrich_shop_catalog_json(
    catalog: &project_r_shared::ShopAiCatalog,
    vault: &AccountVault,
    asset_resolver: &services::asset_resolver::AssetResolverService,
) -> serde_json::Value {
    let enrich_list = |entries: &[project_r_shared::ShopAiEntry]| -> Vec<serde_json::Value> {
        entries
            .iter()
            .map(|entry| {
                let (effective_price, owned_count, total_count) =
                    shop_ai::calculate_offer_price(vault, entry);
                let owned = vault.progression_mode == ProgressionMode::UnlockAll
                    || (total_count > 0 && owned_count >= total_count);

                let primary_tid = entry.template_ids.first().map(String::as_str).unwrap_or("");
                let primary_bare = primary_tid.split(':').last().unwrap_or(primary_tid).trim();
                let primary_lower = primary_bare.to_ascii_lowercase();
                let canonical_bare = services::asset_resolver::resolve_legacy_alias(&primary_lower);
                let manifest = if !primary_bare.is_empty() {
                    asset_resolver
                        .search_cosmetics(canonical_bare, None, false, 1)
                        .into_iter()
                        .find(|m| {
                            m.bare_id.eq_ignore_ascii_case(primary_bare)
                                || m.bare_id.eq_ignore_ascii_case(canonical_bare)
                        })
                } else {
                    None
                };
                let cat_dir = manifest
                    .as_ref()
                    .map(|m| m.category.as_str())
                    .unwrap_or_else(|| services::asset_resolver::normalize_category_dir(primary_tid));
                let local_png_url = if !primary_bare.is_empty() {
                    Some(format!("/api/assets/png/{cat_dir}/{canonical_bare}"))
                } else {
                    None
                };
                let gg_id = asset_resolver.lookup_gg_id(canonical_bare);
                let official_png_url = gg_id
                    .as_ref()
                    .map(|id| format!("https://fortnite.gg/img/items/{id}/icon.png"))
                    .or_else(|| manifest.as_ref().and_then(|m| m.source_png_url.clone()))
                    .or_else(|| {
                        if !primary_bare.is_empty() && cat_dir != "jam_tracks" {
                            Some(format!(
                                "https://fortnite-api.com/images/cosmetics/br/{canonical_bare}/icon.png"
                            ))
                        } else {
                            None
                        }
                    });
                let items_breakdown: Vec<serde_json::Value> = entry
                    .template_ids
                    .iter()
                    .map(|tid| {
                        let bare = tid.split(':').last().unwrap_or(tid).trim();
                        let bare_lower = bare.to_ascii_lowercase();
                        let canon = services::asset_resolver::resolve_legacy_alias(&bare_lower);
                        let item_cat = services::asset_resolver::normalize_category_dir(tid);
                        let item_gg = asset_resolver.lookup_gg_id(canon);
                        json!({
                            "templateId": tid,
                            "bareId": bare,
                            "category": item_cat,
                            "pngUrl": format!("/api/assets/png/{item_cat}/{canon}"),
                            "officialPngUrl": item_gg.map(|id| format!("https://fortnite.gg/img/items/{id}/icon.png")),
                            "exclusive": services::asset_resolver::is_exclusive_bare_id(bare),
                        })
                    })
                    .collect();

                let mut obj = serde_json::to_value(entry).unwrap_or_else(|_| json!({}));
                if let Some(map) = obj.as_object_mut() {
                    map.insert("owned".to_string(), json!(owned));
                    map.insert("owned_count".to_string(), json!(owned_count));
                    map.insert("total_count".to_string(), json!(total_count));
                    map.insert("effective_price_vbucks".to_string(), json!(effective_price));
                    if let Some(ref url) = local_png_url {
                        map.insert("png_url".to_string(), json!(url));
                    }
                    if let Some(ref url) = official_png_url {
                        map.insert("official_png_url".to_string(), json!(url));
                    }
                    map.insert(
                        "chapter".to_string(),
                        json!(manifest.as_ref().and_then(|m| m.chapter.clone())),
                    );
                    map.insert(
                        "season".to_string(),
                        json!(manifest.as_ref().and_then(|m| m.season.clone())),
                    );
                    map.insert(
                        "exclusive".to_string(),
                        json!(
                            manifest.as_ref().is_some_and(|m| m.exclusive)
                                || services::asset_resolver::is_exclusive_bare_id(primary_bare)
                        ),
                    );
                    map.insert("items".to_string(), json!(items_breakdown));
                }
                obj
            })
            .collect()
    };

    let mut payload = serde_json::to_value(catalog).unwrap_or_else(|_| json!({}));
    if let Some(map) = payload.as_object_mut() {
        map.insert("featured".to_string(), json!(enrich_list(&catalog.featured)));
        map.insert("daily".to_string(), json!(enrich_list(&catalog.daily)));
        map.insert(
            "curated_bundles".to_string(),
            json!(enrich_list(&catalog.curated_bundles)),
        );
    }
    payload
}

/// Return the active shop offers: today's imported snapshot when present,
/// otherwise the deterministic daily auto-rotation from the local released catalog.
async fn get_active_shop_offers(
    state: &AppState,
    _vault: &AccountVault,
) -> (Vec<shop_snapshot::SnapshotOffer>, String, String) {
    let today = shop_snapshot::snapshot_day(Utc::now());
    if let Ok(Some(raw)) = state.store.get_meta(shop_snapshot::SHOP_SNAPSHOT_META_KEY) {
        if let Some(stored) = shop_snapshot::parse_stored_snapshot(&raw) {
            if stored.day == today && !stored.offers.is_empty() {
                let rotation_id = format!("{}_{}", stored.source, today.replace('-', ""));
                return (shop_snapshot::with_free_store_offers(stored.offers), stored.source, rotation_id);
            }
        }
    }
    let offers = shop_snapshot::build_daily_snapshot(&today);
    let _ = state.store.set_meta(
        shop_snapshot::SHOP_SNAPSHOT_META_KEY,
        &shop_snapshot::snapshot_to_json(&today, "daily_auto", &offers).to_string(),
    );
    let rotation_id = format!("daily_{}", today.replace('-', ""));
    (shop_snapshot::with_free_store_offers(offers), "daily_auto".to_string(), rotation_id)
}

fn merge_live_storefront(payload: &mut serde_json::Value, live: &serde_json::Value) {
    if let (Some(map), Some(live_map)) = (payload.as_object_mut(), live.as_object()) {
        for key in [
            "refreshIntervalHrs",
            "dailyPurchaseHrs",
            "expiration",
            "rotationId",
            "generatedAt",
            "source",
            "storefronts",
        ] {
            if let Some(value) = live_map.get(key) {
                map.insert(key.to_string(), value.clone());
            }
        }
    }
}

async fn storefront_catalog(State(state): State<Arc<AppState>>) -> impl IntoResponse {
    let vault = match state.store.get_or_create_account(state.store.primary_account_id(), state.store.primary_display_name()) {
        Ok(v) => v,
        Err(e) => return api_error(StatusCode::INTERNAL_SERVER_ERROR, e),
    };
    let catalog = match get_or_refresh_shop(&state, &vault).await {
        Ok(c) => c,
        Err(e) => return api_error(StatusCode::INTERNAL_SERVER_ERROR, e),
    };
    let mut payload = enrich_shop_catalog_json(&catalog, &vault, &state.asset_resolver);
    let (offers, source, rotation_id) = get_active_shop_offers(&state, &vault).await;
    let live = shop_snapshot::build_live_storefront(&offers, &vault, &rotation_id, &source);
    merge_live_storefront(&mut payload, &live);
    (StatusCode::OK, Json(payload))
}

async fn shop_snapshot_get(State(state): State<Arc<AppState>>) -> impl IntoResponse {
    let vault = match state.store.get_or_create_account(state.store.primary_account_id(), state.store.primary_display_name()) {
        Ok(v) => v,
        Err(e) => return api_error(StatusCode::INTERNAL_SERVER_ERROR, e),
    };
    let (offers, source, rotation_id) = get_active_shop_offers(&state, &vault).await;
    (
        StatusCode::OK,
        Json(json!({
            "ok": true,
            "rotationId": rotation_id,
            "source": source,
            "day": shop_snapshot::snapshot_day(Utc::now()),
            "summary": shop_snapshot::snapshot_counts(&offers),
            "offers": offers,
        })),
    )
}

async fn import_shop_snapshot(
    headers: HeaderMap,
    State(state): State<Arc<AppState>>,
    Json(body): Json<serde_json::Value>,
) -> impl IntoResponse {
    if let Err(err) = verify_admin_header(&headers) {
        return err;
    }
    let offers = match shop_snapshot::parse_catalog_snapshot(&body) {
        Ok(o) => o,
        Err(e) => return api_error(StatusCode::BAD_REQUEST, e),
    };
    let day = shop_snapshot::snapshot_day(Utc::now());
    let stored = shop_snapshot::snapshot_to_json(&day, "import", &offers);
    if let Err(e) = state
        .store
        .set_meta(shop_snapshot::SHOP_SNAPSHOT_META_KEY, &stored.to_string())
    {
        return api_error(StatusCode::INTERNAL_SERVER_ERROR, e);
    }
    (
        StatusCode::OK,
        Json(json!({
            "ok": true,
            "day": day,
            "rotationId": format!("import_{}", day.replace('-', "")),
            "source": "import",
            "summary": shop_snapshot::snapshot_counts(&offers),
        })),
    )
}

async fn rotate_shop_now(State(state): State<Arc<AppState>>) -> impl IntoResponse {
    let vault = match state.store.get_or_create_account(state.store.primary_account_id(), state.store.primary_display_name()) {
        Ok(v) => v,
        Err(e) => return api_error(StatusCode::INTERNAL_SERVER_ERROR, e),
    };
    let fresh = shop_ai::generate_shop_rotation(&state.config, &vault);
    if let Err(e) = state.store.save_shop_catalog(&fresh) {
        return api_error(StatusCode::INTERNAL_SERVER_ERROR, e);
    }
    let today = shop_snapshot::snapshot_day(Utc::now());
    let base_offers = shop_snapshot::build_daily_snapshot(&today);
    let _ = state.store.set_meta(
        shop_snapshot::SHOP_SNAPSHOT_META_KEY,
        &shop_snapshot::snapshot_to_json(&today, "daily_auto", &base_offers).to_string(),
    );
    let offers = shop_snapshot::with_free_store_offers(base_offers);
    let mut payload = enrich_shop_catalog_json(&fresh, &vault, &state.asset_resolver);
    let live = shop_snapshot::build_live_storefront(&offers, &vault, &format!("daily_{}", today.replace('-', "")), "daily_auto");
    merge_live_storefront(&mut payload, &live);
    (StatusCode::OK, Json(payload))
}

fn mcp_profile_response(
    vault: &AccountVault,
    profile_id: McpProfileId,
    notifications: Vec<serde_json::Value>,
) -> (StatusCode, Json<serde_json::Value>) {
    let Some(mut profile) = vault.profiles.get(profile_id.as_str()).cloned() else {
        return api_error(
            StatusCode::NOT_FOUND,
            format!("Profile {} not found", profile_id.as_str()),
        );
    };
    if profile_id == McpProfileId::Athena {
        let mut value = serde_json::to_value(&profile).unwrap_or_default();
        crate::exclusivity::sanitize_profile_value(&mut value, vault);
        if let Ok(clean) = serde_json::from_value(value) {
            profile = clean;
        }
        profile.created = chrono::DateTime::parse_from_rfc3339("2017-09-12T00:00:00.000Z")
            .unwrap()
            .with_timezone(&Utc);
        if let Some(attrs) = profile.stats.get_mut("attributes").and_then(|v| v.as_object_mut()) {
            attrs.insert("accountLevel".to_string(), json!(vault.battle_pass_level));
            attrs.insert("level".to_string(), json!(vault.battle_pass_level));
            attrs.insert("book_level".to_string(), json!(vault.battle_pass_level));
            attrs.entry("lifetime_wins".to_string()).or_insert_with(|| json!(0));
            attrs.entry("displayName".to_string()).or_insert_with(|| json!(vault.display_name.clone()));
        }
        crate::competitive::force_profile_attributes(&mut profile, vault);
    } else if profile_id == McpProfileId::CommonCore {
        profile.created = chrono::DateTime::parse_from_rfc3339("2017-07-25T00:00:00.000Z")
            .unwrap()
            .with_timezone(&Utc);
        profile.items.entry("Currency:MtxPurchased".to_string()).or_insert_with(|| McpItem {
            template_id: "Currency:MtxPurchased".to_string(),
            attributes: json!({ "platform": "Shared" }),
            quantity: vault.vbucks,
        });
        profile.items.entry("Currency:MtxGiveaway".to_string()).or_insert_with(|| McpItem {
            template_id: "Currency:MtxGiveaway".to_string(),
            attributes: json!({ "platform": "Shared" }),
            quantity: 0,
        });
        profile.items.entry("Currency:MtxComplimentary".to_string()).or_insert_with(|| McpItem {
            template_id: "Currency:MtxComplimentary".to_string(),
            attributes: json!({ "platform": "Shared" }),
            quantity: 0,
        });
    }
    (
        StatusCode::OK,
        Json(json!({
            "profileRevision": profile.rvn,
            "profileId": profile.profile_id,
            "profileChangesBaseRevision": profile.rvn.saturating_sub(1),
            "profileChanges": [{ "changeType": "fullProfileUpdate", "profile": profile }],
            "profileCommandRevision": profile.command_revision,
            "serverTime": Utc::now(),
            "notifications": notifications,
            "responseVersion": 1
        })),
    )
}

async fn mcp_client_command(
    Path((account_id, operation)): Path<(String, String)>,
    Query(query): Query<HashMap<String, String>>,
    headers: HeaderMap,
    State(state): State<Arc<AppState>>,
    body: Option<Json<serde_json::Value>>,
) -> impl IntoResponse {
    let client_ver = extract_client_version(&headers, &state);
    let client_season = season_num_from_version(&client_ver);
    let profile_key = query
        .get("profileId")
        .map(String::as_str)
        .unwrap_or("athena");

    let Some(parsed_profile) = McpProfileId::parse(profile_key) else {
        return api_error(
            StatusCode::BAD_REQUEST,
            format!("Unsupported MCP profileId: {profile_key}"),
        );
    };

    let payload = body.map(|b| b.0).unwrap_or_else(|| json!({}));

    match operation.as_str() {
        "PurchaseCatalogEntry" => {
            let req: PurchaseCatalogRequest = match serde_json::from_value(payload) {
                Ok(r) => r,
                Err(e) => return api_error(StatusCode::BAD_REQUEST, format!("Invalid purchase payload: {e}")),
            };
            let current_vault = match state.store.get_or_create_account(&account_id, state.store.primary_display_name()) {
                Ok(v) => v,
                Err(e) => return api_error(StatusCode::INTERNAL_SERVER_ERROR, e),
            };
            let catalog = match get_or_refresh_shop(&state, &current_vault).await {
                Ok(c) => c,
                Err(e) => return api_error(StatusCode::INTERNAL_SERVER_ERROR, e),
            };
            let (snapshot_offers, _, _) = get_active_shop_offers(&state, &current_vault).await;
            let mut receipt = None;
            let updated = state.store.mutate_account(&account_id, |vault| {
                let r = match shop_ai::execute_purchase(vault, &catalog, &req) {
                    Ok(r) => Ok(r),
                    Err(e) if e.starts_with("Offer not found") => shop_snapshot::purchase_from_offers(
                        vault,
                        &snapshot_offers,
                        &req.offer_id,
                        req.expected_total_price,
                    ),
                    Err(e) => Err(e),
                }?;
                receipt = Some(r);
                Ok(())
            });
            match updated {
                Ok(vault) => {
                    let _ = state.xmpp_tx.send(xmpp::build_profile_refresh_stanza(
                        &account_id,
                        "ShopAI_Purchase",
                    ));
                    mcp_profile_response(
                        &vault,
                        parsed_profile,
                        vec![json!({ "type": "CatalogPurchase", "receipt": receipt })],
                    )
                }
                Err(e) => api_error(StatusCode::BAD_REQUEST, e),
            }
        }
        "RefundMtxPurchase" => {
            let req: RefundMtxRequest = match serde_json::from_value(payload) {
                Ok(r) => r,
                Err(e) => return api_error(StatusCode::BAD_REQUEST, format!("Invalid refund payload: {e}")),
            };
            let mut refunded = None;
            let updated = state.store.mutate_account(&account_id, |vault| {
                let r = shop_ai::execute_refund(vault, &req)?;
                refunded = Some(r);
                Ok(())
            });
            match updated {
                Ok(vault) => {
                    let _ = state.xmpp_tx.send(xmpp::build_profile_refresh_stanza(
                        &account_id,
                        "ShopAI_Refund",
                    ));
                    mcp_profile_response(
                        &vault,
                        parsed_profile,
                        vec![json!({ "type": "MtxRefund", "receipt": refunded })],
                    )
                }
                Err(e) => api_error(StatusCode::BAD_REQUEST, e),
            }
        }
        "SetCosmeticLockerSlot" => {
            let category = payload
                .get("category")
                .and_then(|v| v.as_str())
                .unwrap_or("Character")
                .to_string();
            let item_to_slot = payload
                .get("itemToSlot")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let slot_idx = payload
                .get("slotIndex")
                .and_then(|v| v.as_i64())
                .unwrap_or(0)
                .max(0) as usize;
            let locker_id = payload
                .get("lockerItem")
                .and_then(|v| v.as_str())
                .unwrap_or("CosmeticLocker:cosmeticlocker_athena")
                .to_string();
            let variant_override = payload
                .get("variantUpdates")
                .and_then(|v| v.as_array())
                .and_then(|arr| arr.first())
                .and_then(|first| {
                    let ch = first.get("channel").and_then(|v| v.as_str())?.to_string();
                    let active = first.get("active").and_then(|v| v.as_str())?.to_string();
                    Some(VariantSelection {
                        channel: ch,
                        active: active.clone(),
                        owned: vec![active],
                    })
                });

            let updated = state.store.mutate_account(&account_id, |vault| {
                let normalized = mcp::athena::apply_slot_to_vault(
                    vault,
                    &locker_id,
                    &category,
                    &item_to_slot,
                    slot_idx,
                    variant_override.clone(),
                )?;
                let _ = mcp::campaign::sync_br_loadout_over_commander(
                    vault,
                    &category,
                    &normalized,
                    slot_idx,
                );
                Ok(())
            });
            match updated {
                Ok(vault) => {
                    let athena_rvn = vault.profiles.get("athena").map(|p| p.rvn).unwrap_or(1);
                    let camp_rvn = vault.profiles.get("campaign").map(|p| p.rvn).unwrap_or(1);
                    let _ = state.xmpp_tx.send(xmpp::build_profile_updated_stanza(
                        &account_id,
                        "athena",
                        athena_rvn,
                        "SetCosmeticLockerSlot",
                    ));
                    let _ = state.xmpp_tx.send(xmpp::build_profile_updated_stanza(
                        &account_id,
                        "campaign",
                        camp_rvn,
                        "SetCosmeticLockerSlot",
                    ));
                    let _ = state.xmpp_tx.send(xmpp::build_profile_refresh_stanza(
                        &account_id,
                        "SetCosmeticLockerSlot",
                    ));
                    mcp_profile_response(&vault, parsed_profile, Vec::new())
                }
                Err(e) => api_error(StatusCode::BAD_REQUEST, e),
            }
        }
        "BulkEquipBattleRoyaleCustomization" => {
            let items = payload
                .get("loadoutData")
                .and_then(|v| v.as_array())
                .cloned()
                .unwrap_or_default();
            let updated = state.store.mutate_account(&account_id, |vault| {
                for entry in &items {
                    let slot = entry.get("slotName").and_then(|v| v.as_str()).unwrap_or("");
                    let item_id = entry.get("itemToSlot").and_then(|v| v.as_str()).unwrap_or("");
                    let idx = entry.get("indexWithinSlot").and_then(|v| v.as_i64()).unwrap_or(0).max(0) as usize;
                    let normalized = mcp::athena::apply_slot_to_vault(
                        vault,
                        "CosmeticLocker:cosmeticlocker_athena",
                        slot,
                        item_id,
                        idx,
                        None,
                    )?;
                    let _ = mcp::campaign::sync_br_loadout_over_commander(
                        vault,
                        slot,
                        &normalized,
                        idx,
                    );
                }
                Ok(())
            });
            match updated {
                Ok(vault) => {
                    let athena_rvn = vault.profiles.get("athena").map(|p| p.rvn).unwrap_or(1);
                    let _ = state.xmpp_tx.send(xmpp::build_profile_updated_stanza(
                        &account_id,
                        "athena",
                        athena_rvn,
                        "BulkEquipBattleRoyaleCustomization",
                    ));
                    let _ = state.xmpp_tx.send(xmpp::build_profile_refresh_stanza(
                        &account_id,
                        "BulkEquipBattleRoyaleCustomization",
                    ));
                    mcp_profile_response(&vault, parsed_profile, Vec::new())
                }
                Err(e) => api_error(StatusCode::BAD_REQUEST, e),
            }
        }
        "EquipBattleRoyaleCustomization" => {
            let slot_name = payload
                .get("slotName")
                .and_then(|v| v.as_str())
                .unwrap_or("Character")
                .to_string();
            let item_to_slot = payload
                .get("itemToSlot")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let index = payload
                .get("indexWithinSlot")
                .and_then(|v| v.as_i64())
                .unwrap_or(0)
                .max(0) as usize;
            let variant_override = payload
                .get("variantUpdates")
                .and_then(|v| v.as_array())
                .and_then(|arr| arr.first())
                .and_then(|first| {
                    let ch = first.get("channel").and_then(|v| v.as_str())?.to_string();
                    let active = first.get("active").and_then(|v| v.as_str())?.to_string();
                    Some(VariantSelection {
                        channel: ch,
                        active: active.clone(),
                        owned: vec![active],
                    })
                });

            let updated = state.store.mutate_account(&account_id, |vault| {
                let normalized = mcp::athena::apply_slot_to_vault(
                    vault,
                    "CosmeticLocker:cosmeticlocker_athena",
                    &slot_name,
                    &item_to_slot,
                    index,
                    variant_override.clone(),
                )?;
                let _ = mcp::campaign::sync_br_loadout_over_commander(
                    vault,
                    &slot_name,
                    &normalized,
                    index,
                );
                Ok(())
            });
            match updated {
                Ok(vault) => {
                    let athena_rvn = vault.profiles.get("athena").map(|p| p.rvn).unwrap_or(1);
                    let _ = state.xmpp_tx.send(xmpp::build_profile_updated_stanza(
                        &account_id,
                        "athena",
                        athena_rvn,
                        "EquipBattleRoyaleCustomization",
                    ));
                    let _ = state.xmpp_tx.send(xmpp::build_profile_refresh_stanza(
                        &account_id,
                        "EquipBattleRoyaleCustomization",
                    ));
                    mcp_profile_response(&vault, parsed_profile, Vec::new())
                }
                Err(e) => api_error(StatusCode::BAD_REQUEST, e),
            }
        }
        "SetBattleRoyaleBanner" => {
            // Battle Royale banner picker sends homebaseBannerIconId / homebaseBannerColorId.
            let banner_icon = payload
                .get("homebaseBannerIconId")
                .or_else(|| payload.get("bannerIconTemplateName"))
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let banner_color = payload
                .get("homebaseBannerColorId")
                .or_else(|| payload.get("bannerColorTemplateName"))
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let updated = state.store.mutate_account(&account_id, |vault| {
                mcp::athena::set_cosmetic_locker_banner(
                    vault,
                    "CosmeticLocker:cosmeticlocker_athena",
                    &banner_icon,
                    &banner_color,
                )
            });
            match updated {
                Ok(vault) => {
                    let athena_rvn = vault.profiles.get("athena").map(|p| p.rvn).unwrap_or(1);
                    let _ = state.xmpp_tx.send(xmpp::build_profile_updated_stanza(
                        &account_id,
                        "athena",
                        athena_rvn,
                        "SetBattleRoyaleBanner",
                    ));
                    mcp_profile_response(&vault, parsed_profile, Vec::new())
                }
                Err(e) => api_error(StatusCode::BAD_REQUEST, e),
            }
        }
        "SetCosmeticLockerBanner" => {
            let locker_id = payload
                .get("lockerItem")
                .and_then(|v| v.as_str())
                .unwrap_or("CosmeticLocker:cosmeticlocker_athena")
                .to_string();
            let banner_icon = payload
                .get("bannerIconTemplateName")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let banner_color = payload
                .get("bannerColorTemplateName")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();

            let updated = state.store.mutate_account(&account_id, |vault| {
                mcp::athena::set_cosmetic_locker_banner(
                    vault,
                    &locker_id,
                    &banner_icon,
                    &banner_color,
                )
            });
            match updated {
                Ok(vault) => {
                    let athena_rvn = vault.profiles.get("athena").map(|p| p.rvn).unwrap_or(1);
                    let _ = state.xmpp_tx.send(xmpp::build_profile_updated_stanza(
                        &account_id,
                        "athena",
                        athena_rvn,
                        "SetCosmeticLockerBanner",
                    ));
                    mcp_profile_response(&vault, parsed_profile, Vec::new())
                }
                Err(e) => api_error(StatusCode::BAD_REQUEST, e),
            }
        }
        "SetPartyPlaylist" | "SetPlaylist" | "SetGameplayMode" | "SetActivePlaylist" | "SetSelectedPlaylist" => {
            let Some(playlist) = playlist_modes::playlist_from_json(&payload) else {
                return api_error(StatusCode::BAD_REQUEST, "Unsupported playlist");
            };
            let updated = state.store.mutate_account(&account_id, |vault| {
                vault.selected_playlist = playlist.clone();
                Ok(())
            });
            match updated {
                Ok(vault) => mcp_profile_response(&vault, parsed_profile, Vec::new()),
                Err(e) => api_error(StatusCode::BAD_REQUEST, e),
            }
        }
        "SetCosmeticLockerName" => {
            let locker_id = payload
                .get("lockerItem")
                .and_then(|v| v.as_str())
                .unwrap_or("CosmeticLocker:cosmeticlocker_athena")
                .to_string();
            let name = payload
                .get("name")
                .and_then(|v| v.as_str())
                .unwrap_or("Loadout 1")
                .to_string();
            let updated = state.store.mutate_account(&account_id, |vault| {
                mcp::athena::set_cosmetic_locker_name(vault, &locker_id, &name)
            });
            match updated {
                Ok(vault) => {
                    let athena_rvn = vault.profiles.get("athena").map(|p| p.rvn).unwrap_or(1);
                    let _ = state.xmpp_tx.send(xmpp::build_profile_updated_stanza(
                        &account_id,
                        "athena",
                        athena_rvn,
                        "SetCosmeticLockerName",
                    ));
                    mcp_profile_response(&vault, parsed_profile, Vec::new())
                }
                Err(e) => api_error(StatusCode::BAD_REQUEST, e),
            }
        }
        "MarkItemSeen" => {
            let item_ids: Vec<String> = payload
                .get("itemIds")
                .and_then(|v| v.as_array())
                .map(|arr| arr.iter().filter_map(|x| x.as_str().map(ToString::to_string)).collect())
                .unwrap_or_default();
            let updated = state.store.mutate_account(&account_id, |vault| {
                if let Some(profile) = vault.profiles.get_mut(parsed_profile.as_str()) {
                    for id in &item_ids {
                        if let Some(item) = profile.items.get_mut(id) {
                            if let Some(obj) = item.attributes.as_object_mut() {
                                obj.insert("item_seen".to_string(), json!(true));
                            }
                        }
                    }
                    profile.rvn += 1;
                    profile.command_revision += 1;
                }
                Ok(())
            });
            match updated {
                Ok(vault) => mcp_profile_response(&vault, parsed_profile, Vec::new()),
                Err(e) => api_error(StatusCode::BAD_REQUEST, e),
            }
        }
        "SetItemFavoriteStatusBatch" => {
            let item_ids: Vec<String> = payload
                .get("itemIds")
                .and_then(|v| v.as_array())
                .map(|arr| arr.iter().filter_map(|x| x.as_str().map(ToString::to_string)).collect())
                .unwrap_or_default();
            let fav_flags: Vec<bool> = payload
                .get("itemFavStatus")
                .and_then(|v| v.as_array())
                .map(|arr| arr.iter().map(|x| x.as_bool().unwrap_or(false)).collect())
                .unwrap_or_default();
            let updated = state.store.mutate_account(&account_id, |vault| {
                if let Some(profile) = vault.profiles.get_mut(parsed_profile.as_str()) {
                    for (idx, id) in item_ids.iter().enumerate() {
                        let fav = fav_flags.get(idx).copied().unwrap_or(true);
                        if let Some(item) = profile.items.get_mut(id) {
                            if let Some(obj) = item.attributes.as_object_mut() {
                                obj.insert("favorite".to_string(), json!(fav));
                            }
                        }
                    }
                    profile.rvn += 1;
                    profile.command_revision += 1;
                }
                Ok(())
            });
            match updated {
                Ok(vault) => mcp_profile_response(&vault, parsed_profile, Vec::new()),
                Err(e) => api_error(StatusCode::BAD_REQUEST, e),
            }
        }
        "SetAffiliateName" => {
            let affiliate = payload
                .get("affiliateName")
                .and_then(|v| v.as_str())
                .unwrap_or("epicgames")
                .to_string();
            let updated = state.store.mutate_account(&account_id, |vault| {
                if let Some(cc) = vault.profiles.get_mut("common_core") {
                    if let Some(attrs) = cc.stats.get_mut("attributes").and_then(|v| v.as_object_mut()) {
                        attrs.insert("mtx_affiliate".to_string(), json!(affiliate));
                        attrs.insert("mtx_affiliate_set_time".to_string(), json!(Utc::now()));
                    }
                    cc.rvn += 1;
                    cc.command_revision += 1;
                }
                Ok(())
            });
            match updated {
                Ok(vault) => mcp_profile_response(&vault, parsed_profile, Vec::new()),
                Err(e) => api_error(StatusCode::BAD_REQUEST, e),
            }
        }
        "SetReceiveGiftsEnabled" => {
            let enabled = payload
                .get("bReceiveGifts")
                .and_then(|v| v.as_bool())
                .unwrap_or(false);
            let updated = state.store.mutate_account(&account_id, |vault| {
                if let Some(cc) = vault.profiles.get_mut("common_core") {
                    if let Some(attrs) = cc.stats.get_mut("attributes").and_then(|v| v.as_object_mut()) {
                        attrs.insert("allowed_to_receive_gifts".to_string(), json!(enabled));
                    }
                    cc.rvn += 1;
                    cc.command_revision += 1;
                }
                Ok(())
            });
            match updated {
                Ok(vault) => mcp_profile_response(&vault, parsed_profile, Vec::new()),
                Err(e) => api_error(StatusCode::BAD_REQUEST, e),
            }
        }
        "CreateNewIsland" => {
            let slot_idx = payload
                .get("slotIndex")
                .or_else(|| payload.get("slot_index"))
                .and_then(|v| v.as_u64())
                .unwrap_or(1)
                .clamp(1, CREATIVE_MAX_ISLAND_SLOTS as u64) as u8;
            let title = payload
                .get("title")
                .and_then(|v| v.as_str())
                .unwrap_or("New Creative Island")
                .to_string();
            let template_id = payload
                .get("templateId")
                .or_else(|| payload.get("template_id"))
                .and_then(|v| v.as_str())
                .unwrap_or("Athena_Creative_Meadow_01")
                .to_string();

            let mut slot = CreativeIslandSlot::default_for_slot(&account_id, slot_idx, &client_ver);
            slot.title = title;
            slot.template_id = template_id.clone();
            if let Err(e) = state.store.save_creative_island(&account_id, &slot) {
                return api_error(StatusCode::INTERNAL_SERVER_ERROR, e);
            }
            let updated = state.store.mutate_account(&account_id, |vault| {
                if let Some(creative) = vault.profiles.get_mut("creative") {
                    creative.items.insert(
                        format!("Creative:island_slot_{}", slot.slot_index),
                        McpItem {
                            template_id: format!("CreativePlot:{template_id}"),
                            attributes: json!({
                                "island_slot": slot.slot_index,
                                "island_code": slot.island_code,
                                "title": slot.title,
                                "description": slot.description,
                                "deleted": false
                            }),
                            quantity: 1,
                        },
                    );
                    creative.rvn += 1;
                    creative.command_revision += 1;
                }
                Ok(())
            });
            match updated {
                Ok(vault) => mcp_profile_response(
                    &vault,
                    McpProfileId::Creative,
                    vec![json!({ "type": "CreativeIslandCreated", "island": slot })],
                ),
                Err(e) => api_error(StatusCode::BAD_REQUEST, e),
            }
        }
        "UpdateIslandDescription" => {
            let slot_idx = payload
                .get("slotIndex")
                .or_else(|| payload.get("slot_index"))
                .and_then(|v| v.as_u64())
                .unwrap_or(1)
                .clamp(1, CREATIVE_MAX_ISLAND_SLOTS as u64) as u8;
            let mut slot = match state
                .store
                .get_or_init_creative_island(&account_id, slot_idx, &client_ver)
            {
                Ok(s) => s,
                Err(e) => return api_error(StatusCode::INTERNAL_SERVER_ERROR, e),
            };
            if let Some(t) = payload.get("title").and_then(|v| v.as_str()) {
                slot.title = t.to_string();
            }
            if let Some(d) = payload.get("description").and_then(|v| v.as_str()) {
                slot.description = d.to_string();
            }
            if let Some(pub_flag) = payload.get("published").and_then(|v| v.as_bool()) {
                slot.published = pub_flag;
            }
            slot.updated_at = Utc::now();
            if let Err(e) = state.store.save_creative_island(&account_id, &slot) {
                return api_error(StatusCode::INTERNAL_SERVER_ERROR, e);
            }
            let updated = state.store.mutate_account(&account_id, |vault| {
                if let Some(creative) = vault.profiles.get_mut("creative") {
                    creative.rvn += 1;
                    creative.command_revision += 1;
                }
                Ok(())
            });
            match updated {
                Ok(vault) => mcp_profile_response(&vault, McpProfileId::Creative, Vec::new()),
                Err(e) => api_error(StatusCode::BAD_REQUEST, e),
            }
        }
        "DeleteIsland" => {
            let slot_idx = payload
                .get("slotIndex")
                .or_else(|| payload.get("slot_index"))
                .and_then(|v| v.as_u64())
                .unwrap_or(1)
                .clamp(1, CREATIVE_MAX_ISLAND_SLOTS as u64) as u8;
            let _ = state.store.get_or_init_creative_island(&account_id, slot_idx, &client_ver);
            let slot = match state.store.delete_creative_island(&account_id, slot_idx) {
                Ok(s) => s,
                Err(e) => return api_error(StatusCode::BAD_REQUEST, e),
            };
            let updated = state.store.mutate_account(&account_id, |vault| {
                if let Some(creative) = vault.profiles.get_mut("creative") {
                    if let Some(item) = creative.items.get_mut(&format!("Creative:island_slot_{slot_idx}")) {
                        if let Some(obj) = item.attributes.as_object_mut() {
                            obj.insert("deleted".to_string(), json!(true));
                        }
                    }
                    creative.rvn += 1;
                    creative.command_revision += 1;
                }
                Ok(())
            });
            match updated {
                Ok(vault) => mcp_profile_response(
                    &vault,
                    McpProfileId::Creative,
                    vec![json!({ "type": "CreativeIslandDeleted", "slot": slot.slot_index })],
                ),
                Err(e) => api_error(StatusCode::BAD_REQUEST, e),
            }
        }
        "DuplicateIsland" => {
            let src_idx = payload
                .get("sourceSlotIndex")
                .or_else(|| payload.get("slotIndex"))
                .and_then(|v| v.as_u64())
                .unwrap_or(1)
                .clamp(1, CREATIVE_MAX_ISLAND_SLOTS as u64) as u8;
            let dst_idx = payload
                .get("targetSlotIndex")
                .and_then(|v| v.as_u64())
                .map(|n| n.clamp(1, CREATIVE_MAX_ISLAND_SLOTS as u64) as u8);
            let copy = match state
                .store
                .duplicate_creative_island(&account_id, src_idx, dst_idx, &client_ver)
            {
                Ok(s) => s,
                Err(e) => return api_error(StatusCode::BAD_REQUEST, e),
            };
            let updated = state.store.mutate_account(&account_id, |vault| {
                if let Some(creative) = vault.profiles.get_mut("creative") {
                    creative.items.insert(
                        format!("Creative:island_slot_{}", copy.slot_index),
                        McpItem {
                            template_id: format!("CreativePlot:{}", copy.template_id),
                            attributes: json!({
                                "island_slot": copy.slot_index,
                                "island_code": copy.island_code,
                                "title": copy.title,
                                "deleted": false
                            }),
                            quantity: 1,
                        },
                    );
                    creative.rvn += 1;
                    creative.command_revision += 1;
                }
                Ok(())
            });
            match updated {
                Ok(vault) => mcp_profile_response(
                    &vault,
                    McpProfileId::Creative,
                    vec![json!({ "type": "CreativeIslandDuplicated", "island": copy })],
                ),
                Err(e) => api_error(StatusCode::BAD_REQUEST, e),
            }
        }
        "RestoreDeletedIsland" => {
            let slot_idx = payload
                .get("slotIndex")
                .or_else(|| payload.get("slot_index"))
                .and_then(|v| v.as_u64())
                .unwrap_or(1)
                .clamp(1, CREATIVE_MAX_ISLAND_SLOTS as u64) as u8;
            let slot = match state.store.restore_deleted_creative_island(&account_id, slot_idx) {
                Ok(s) => s,
                Err(e) => return api_error(StatusCode::BAD_REQUEST, e),
            };
            let updated = state.store.mutate_account(&account_id, |vault| {
                if let Some(creative) = vault.profiles.get_mut("creative") {
                    if let Some(item) = creative.items.get_mut(&format!("Creative:island_slot_{slot_idx}")) {
                        if let Some(obj) = item.attributes.as_object_mut() {
                            obj.insert("deleted".to_string(), json!(false));
                        }
                    }
                    creative.rvn += 1;
                    creative.command_revision += 1;
                }
                Ok(())
            });
            match updated {
                Ok(vault) => mcp_profile_response(
                    &vault,
                    McpProfileId::Creative,
                    vec![json!({ "type": "CreativeIslandRestored", "slot": slot.slot_index })],
                ),
                Err(e) => api_error(StatusCode::BAD_REQUEST, e),
            }
        }
        "CraftWorldItem"
        | "UpgradeItemBulk"
        | "PromoteItem"
        | "ConvertItem"
        | "RecycleItemBatch"
        | "SetHeroLoadout"
        | "AssignWorkerToSquad"
        | "PurchaseOrUpgradeHomebaseNode" => {
            let updated = state.store.mutate_account(&account_id, |vault| {
                if let Some(res) = stw::max_inventory::handle_stw_mcp_operation(
                    vault,
                    operation.as_str(),
                    &payload,
                ) {
                    res
                } else {
                    Ok(())
                }
            });
            match updated {
                Ok(vault) => {
                    broadcast_profile_updates(
                        &state,
                        &account_id,
                        &vault,
                        &["campaign", "theater0", "outpost0"],
                        operation.as_str(),
                    );
                    mcp_profile_response(&vault, parsed_profile, Vec::new())
                }
                Err(e) => api_error(StatusCode::BAD_REQUEST, e),
            }
        }
        "ClaimCollectedRewards" => {
            let mut claimed = serde_json::Value::Null;
            let updated = state.store.mutate_account(&account_id, |vault| {
                lobby::ensure_lobby_state(vault);
                claimed = lobby::claim_collected_rewards(vault)?;
                Ok(())
            });
            match updated {
                Ok(vault) => {
                    broadcast_profile_updates(
                        &state,
                        &account_id,
                        &vault,
                        &["athena", "common_core"],
                        "ClaimCollectedRewards",
                    );
                    mcp_profile_response(
                        &vault,
                        parsed_profile,
                        vec![json!({ "type": "ClaimCollectedRewards", "rewards": claimed })],
                    )
                }
                Err(e) => api_error(StatusCode::BAD_REQUEST, e),
            }
        }
        "ClaimQuestReward" => {
            let quest_id = payload
                .get("questId")
                .or_else(|| payload.get("quest_id"))
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim()
                .to_string();
            if quest_id.is_empty() {
                return api_error(StatusCode::BAD_REQUEST, "questId is required.");
            }
            let mut claimed = serde_json::Value::Null;
            let updated = state.store.mutate_account(&account_id, |vault| {
                lobby::ensure_lobby_state(vault);
                claimed = lobby::claim_quest_reward(vault, &quest_id)?;
                Ok(())
            });
            match updated {
                Ok(vault) => {
                    broadcast_profile_updates(
                        &state,
                        &account_id,
                        &vault,
                        &["athena", "common_core"],
                        "ClaimQuestReward",
                    );
                    mcp_profile_response(
                        &vault,
                        parsed_profile,
                        vec![json!({ "type": "ClaimQuestReward", "reward": claimed })],
                    )
                }
                Err(e) => api_error(StatusCode::BAD_REQUEST, e),
            }
        }
        "ClientQuestLogin" | "AthenaClientQuestLogin" => {
            let updated = state.store.mutate_account(&account_id, |vault| {
                lobby::ensure_lobby_state(vault);
                Ok(())
            });
            match updated {
                Ok(vault) => {
                    let quests = lobby::client_quest_login(&vault);
                    mcp_profile_response(
                        &vault,
                        parsed_profile,
                        vec![json!({ "type": "ClientQuestLogin", "quests": quests })],
                    )
                }
                Err(e) => api_error(StatusCode::BAD_REQUEST, e),
            }
        }
        // Standard read/quest profile operations (ClaimMfaEnabled, QueryProfile, UpdateQuestClientObjectives, etc.)
        _ => {
            let vault = match state.store.get_or_create_account(&account_id, state.store.primary_display_name()) {
                Ok(v) => v,
                Err(e) => return api_error(StatusCode::INTERNAL_SERVER_ERROR, e),
            };
            let is_stw_profile = matches!(
                parsed_profile,
                McpProfileId::Campaign
                    | McpProfileId::Theater0
                    | McpProfileId::Theater1
                    | McpProfileId::Theater2
                    | McpProfileId::Outpost
                    | McpProfileId::Outpost0
                    | McpProfileId::CollectionBookSchematics0
                    | McpProfileId::CollectionBookPeople0
            );
            let Some(mut profile) = (if is_stw_profile {
                stw::max_inventory::adapt_for_query(&vault, parsed_profile, &client_ver)
            } else {
                vault.profiles.get(parsed_profile.as_str()).cloned()
            }) else {
                return api_error(StatusCode::NOT_FOUND, "Profile not found");
            };
            if parsed_profile == McpProfileId::Athena {
                let mut value = serde_json::to_value(&profile).unwrap_or_default();
                crate::exclusivity::sanitize_profile_value(&mut value, &vault);
                if let Ok(clean) = serde_json::from_value(value) {
                    profile = clean;
                }
            }
            portal_sync::fill_missing_profile_attributes(
                &mut profile,
                parsed_profile,
                &vault.portal_sync,
            );
            profile.version = client_ver.clone();
            if parsed_profile == McpProfileId::Athena {
                profile.created = chrono::DateTime::parse_from_rfc3339("2017-09-12T00:00:00.000Z")
                    .unwrap()
                    .with_timezone(&Utc);
                if let Some(attrs) = profile.stats.get_mut("attributes").and_then(|v| v.as_object_mut()) {
                    attrs.insert("season_num".to_string(), json!(client_season));
                    attrs.insert("accountLevel".to_string(), json!(vault.battle_pass_level));
                    attrs.insert("level".to_string(), json!(vault.battle_pass_level));
                    attrs.insert("book_level".to_string(), json!(vault.battle_pass_level));
                    attrs.entry("lifetime_wins".to_string()).or_insert_with(|| json!(0));
                    attrs.entry("displayName".to_string()).or_insert_with(|| json!(vault.display_name.clone()));
                }
                crate::competitive::force_profile_attributes(&mut profile, &vault);
            } else if parsed_profile == McpProfileId::CommonCore {
                profile.created = chrono::DateTime::parse_from_rfc3339("2017-07-25T00:00:00.000Z")
                    .unwrap()
                    .with_timezone(&Utc);
                profile.items.entry("Currency:MtxPurchased".to_string()).or_insert_with(|| McpItem {
                    template_id: "Currency:MtxPurchased".to_string(),
                    attributes: json!({ "platform": "Shared" }),
                    quantity: vault.vbucks,
                });
                profile.items.entry("Currency:MtxGiveaway".to_string()).or_insert_with(|| McpItem {
                    template_id: "Currency:MtxGiveaway".to_string(),
                    attributes: json!({ "platform": "Shared" }),
                    quantity: 0,
                });
                profile.items.entry("Currency:MtxComplimentary".to_string()).or_insert_with(|| McpItem {
                    template_id: "Currency:MtxComplimentary".to_string(),
                    attributes: json!({ "platform": "Shared" }),
                    quantity: 0,
                });
            }
            let resp = McpResponse {
                profile_revision: profile.rvn,
                profile_id: profile.profile_id.clone(),
                profile_changes_base_revision: profile.rvn,
                profile_changes: vec![McpProfileChange {
                    change_type: "fullProfileUpdate".to_string(),
                    item_id: None,
                    item: None,
                    name: Some("profile".to_string()),
                    value: Some(serde_json::to_value(&profile).unwrap_or_default()),
                }],
                profile_command_revision: profile.command_revision,
                server_time: Utc::now(),
                multi_update: Vec::new(),
                notifications: Vec::new(),
                response_version: 1,
            };
            (StatusCode::OK, Json(serde_json::to_value(resp).unwrap_or_default()))
        }
    }
}

async fn locker_v4_get(
    Path((deployment_id, account_id)): Path<(String, String)>,
    State(state): State<Arc<AppState>>,
) -> impl IntoResponse {
    match state.store.get_or_create_account(&account_id, state.store.primary_display_name()) {
        Ok(vault) => {
            let active = vault
                .locker_v4_loadouts
                .get(&vault.active_locker_v4_id)
                .cloned();
            (
                StatusCode::OK,
                Json(json!({
                    "deploymentId": deployment_id,
                    "accountId": account_id,
                    "activeLoadoutId": vault.active_locker_v4_id,
                    "activeLoadout": active,
                    "loadouts": vault.locker_v4_loadouts
                })),
            )
        }
        Err(e) => api_error(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

async fn locker_v4_put(
    Path((deployment_id, account_id, loadout_id)): Path<(String, String, String)>,
    State(state): State<Arc<AppState>>,
    Json(mut loadout): Json<LockerV4Loadout>,
) -> impl IntoResponse {
    loadout.deployment_id = deployment_id;
    loadout.account_id = account_id.clone();
    loadout.loadout_id = loadout_id.clone();
    loadout.updated_at = Utc::now();

    let updated = state.store.mutate_account(&account_id, |vault| {
        vault.active_locker_v4_id = loadout_id.clone();
        vault.locker_v4_loadouts.insert(loadout_id.clone(), loadout.clone());
        Ok(())
    });

    match updated {
        Ok(_) => {
            let _ = state.xmpp_tx.send(xmpp::build_profile_refresh_stanza(
                &account_id,
                "LockerV4_Update",
            ));
            (StatusCode::OK, Json(serde_json::to_value(loadout).unwrap_or_default()))
        }
        Err(e) => api_error(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

const INFINITE_HMAC_FALLBACK_SECRET: &str = "projectr-infinite-royale-local-v44";

fn infinite_hmac_secret() -> String {
    std::env::var("PROJECTR_INFINITE_HMAC_SECRET")
        .ok()
        .filter(|s| !s.trim().is_empty())
        .or_else(|| {
            std::env::var("PROJECTR_ADMIN_SECRET")
                .ok()
                .filter(|s| !s.trim().is_empty())
        })
        .unwrap_or_else(|| INFINITE_HMAC_FALLBACK_SECRET.to_string())
}

fn infinite_state_json(account_id: &str, state: &project_r_shared::InfiniteRoyaleState) -> serde_json::Value {
    json!({
        "accountId": account_id,
        "isInfinite": state.is_infinite,
        "infiniteLevel": state.infinite_level,
        "lastWinMatchId": state.last_win_match_id,
        "playlistId": state.playlist_id,
        "loadout": state.loadout,
        "updatedAt": state.updated_at,
    })
}

/// Apply an Infinite Royale state payload (win handoff or manual set) to the vault.
fn apply_infinite_state_from_payload(
    vault: &mut AccountVault,
    payload: &serde_json::Value,
) -> Result<serde_json::Value, String> {
    let is_infinite = payload
        .get("isInfinite")
        .or_else(|| payload.get("is_infinite"))
        .and_then(|v| v.as_bool())
        .unwrap_or(true);
    let now = Utc::now();
    if is_infinite {
        let had_state = vault.infinite_royale.is_infinite;
        let requested_level = payload
            .get("infiniteLevel")
            .or_else(|| payload.get("infinite_level"))
            .and_then(|v| v.as_u64())
            .map(|v| v.min(9999) as u32)
            .filter(|v| *v > 0);
        let auto_level = if had_state {
            vault.infinite_royale.infinite_level.max(1)
        } else {
            1
        };
        vault.infinite_royale.infinite_level = requested_level
            .map(|lvl| vault.infinite_royale.infinite_level.max(lvl))
            .unwrap_or_else(|| vault.infinite_royale.infinite_level.max(auto_level).max(1));
        vault.infinite_royale.is_infinite = true;
        if let Some(mid) = payload
            .get("match_id")
            .or_else(|| payload.get("matchId"))
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            vault.infinite_royale.last_win_match_id = mid.to_string();
        }
        if let Some(pid) = payload
            .get("playlist_id")
            .or_else(|| payload.get("playlistId"))
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            vault.infinite_royale.playlist_id = pid.to_string();
        }
        if let Some(inv) = payload.get("inventory").or_else(|| payload.get("loadout")) {
            if !inv.is_null() {
                vault.infinite_royale.loadout = inv.clone();
            }
        }
        vault.infinite_royale.updated_at = Some(now);
    } else {
        vault.infinite_royale.is_infinite = false;
        vault.infinite_royale.updated_at = Some(now);
    }

    let snapshot = vault.infinite_royale.clone();
    if let Some(athena) = vault.profiles.get_mut("athena") {
        if let Some(attrs) = athena.stats.get_mut("attributes").and_then(|v| v.as_object_mut()) {
            attrs.insert(
                "infinite".to_string(),
                json!({
                    "isInfinite": snapshot.is_infinite,
                    "infiniteLevel": snapshot.infinite_level,
                    "lastWinMatchId": snapshot.last_win_match_id,
                }),
            );
        }
        athena.rvn += 1;
        athena.command_revision += 1;
        athena.updated = now;
    }
    Ok(infinite_state_json(&vault.account_id, &snapshot))
}

/// HMAC-signed win handoff from the gameserver. Sets is_infinite = true and stores
/// the winning WorldInventory snapshot for the next Barrier Bay drop.
async fn post_internal_infinite_state(
    headers: HeaderMap,
    State(state): State<Arc<AppState>>,
    body: String,
) -> impl IntoResponse {
    let secret = infinite_hmac_secret();
    let provided_sig = headers
        .get("x-projectr-signature")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase();
    let expected_sig = project_r_shared::hmac_sha256_hex(secret.as_bytes(), body.as_bytes());
    let signature_ok = !provided_sig.is_empty()
        && constant_time_eq(provided_sig.as_bytes(), expected_sig.as_bytes());
    let admin_ok = verify_admin_header(&headers).is_ok();
    if !signature_ok && !admin_ok {
        return api_error(StatusCode::UNAUTHORIZED, "Invalid Infinite Royale signature");
    }
    let payload: serde_json::Value = match serde_json::from_str(&body) {
        Ok(v) => v,
        Err(e) => return api_error(StatusCode::BAD_REQUEST, format!("Invalid Infinite payload: {e}")),
    };
    let account_id = payload
        .get("account_id")
        .or_else(|| payload.get("accountId"))
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(state.store.primary_account_id())
        .to_string();
    let mut result = serde_json::Value::Null;
    let updated = state.store.mutate_account(&account_id, |vault| {
        result = apply_infinite_state_from_payload(vault, &payload)?;
        Ok(())
    });
    match updated {
        Ok(_) => {
            let _ = state.xmpp_tx.send(xmpp::build_profile_refresh_stanza(
                &account_id,
                "InfiniteRoyale",
            ));
            (StatusCode::OK, Json(result))
        }
        Err(e) => api_error(StatusCode::BAD_REQUEST, e),
    }
}

async fn infinite_state_get(
    Query(query): Query<HashMap<String, String>>,
    State(state): State<Arc<AppState>>,
) -> impl IntoResponse {
    let account_id = query
        .get("account_id")
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .unwrap_or(state.store.primary_account_id())
        .to_string();
    match state.store.get_or_create_account(&account_id, state.store.primary_display_name()) {
        Ok(vault) => (StatusCode::OK, Json(infinite_state_json(&account_id, &vault.infinite_royale))),
        Err(e) => api_error(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

async fn infinite_state_set(
    State(state): State<Arc<AppState>>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let account_id = payload
        .get("account_id")
        .or_else(|| payload.get("accountId"))
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(state.store.primary_account_id())
        .to_string();
    let mut result = serde_json::Value::Null;
    let updated = state.store.mutate_account(&account_id, |vault| {
        result = apply_infinite_state_from_payload(vault, &payload)?;
        Ok(())
    });
    match updated {
        Ok(_) => (StatusCode::OK, Json(result)),
        Err(e) => api_error(StatusCode::BAD_REQUEST, e),
    }
}

async fn match_reward(
    State(state): State<Arc<AppState>>,
    Json(raw): Json<serde_json::Value>,
) -> impl IntoResponse {
    let req: MatchRewardRequest = match serde_json::from_value(raw.clone()) {
        Ok(r) => r,
        Err(e) => return api_error(StatusCode::BAD_REQUEST, format!("Invalid match reward payload: {e}")),
    };
    let account_id = req
        .account_id
        .clone()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| state.store.primary_account_id().to_string());
    let gold_bars_delta = raw.get("gold_bars_delta").and_then(|v| v.as_i64()).unwrap_or(0);
    let crown_win = raw.get("crown_win").and_then(|v| v.as_bool()).unwrap_or(false);
    let msk_mythic_cache = raw.get("msk_mythic_cache").and_then(|v| v.as_bool()).unwrap_or(false);
    let match_id = raw.get("match_id").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let playlist_id_raw = raw
        .get("playlist_id")
        .or_else(|| raw.get("playlistId"))
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .to_string();

    if let Ok(existing) = state.store.get_or_create_account(&account_id, state.store.primary_display_name()) {
        if is_public_online_mode(&state) {
            if let Err(msg) = security::isolation::ensure_online_progression_allowed(&existing) {
                return api_error(StatusCode::FORBIDDEN, msg);
            }
        }
    }

    let mut reward_res = None;
    let mut pass_result: Option<serde_json::Value> = None;
    let mut sprite_result: Option<serde_json::Value> = None;
    let mut ranked_result: Option<serde_json::Value> = None;
    let updated = state.store.mutate_account(&account_id, |vault| {
        if is_public_online_mode(&state) {
            security::isolation::ensure_online_progression_allowed(vault)?;
        }
        reward_res = Some(shop_ai::apply_match_reward(&state.config, vault, &req));
        let xp_gain = req.xp_earned.unwrap_or_else(|| {
            u64::from(req.eliminations) * 500
                + if req.victory_royale { 5000 } else { 1000 }
                + if req.stw_mission_completed { 4000 } else { 0 }
        });
        pass_result = Some(lobby::apply_match_xp(vault, &playlist_id_raw, xp_gain));
        if playlist_id_raw.to_ascii_lowercase().contains("infinite") {
            sprite_result = Some(lobby::record_infinite_eliminations(vault, req.eliminations));
        }
        if !match_id.is_empty() {
            let _ = lobby::record_replay(
                vault,
                &json!({
                    "match_id": match_id,
                    "playlist_id": if playlist_id_raw.is_empty() { "Playlist_DefaultSolo" } else { playlist_id_raw.as_str() },
                    "outcome": if req.victory_royale { "victory" } else { "completed" },
                    "eliminations": req.eliminations,
                    "duration_seconds": req.creative_minutes.saturating_mul(60),
                }),
            );
        }
        // Winning a Battle Royale (Infinite Royale) makes the player an Infinite.
        let playlist_lower = playlist_id_raw.to_ascii_lowercase();
        let infinite_eligibility = req.victory_royale
            && !req.stw_mission_completed
            && req.mode == project_r_shared::MatchRewardMode::BattleRoyale
            && !playlist_lower.contains("reload")
            && !playlist_lower.contains("blastberry")
            && !playlist_lower.contains("og_")
            && !playlist_lower.contains("arena")
            && !playlist_lower.contains("creative");
        if infinite_eligibility {
            let inf = &mut vault.infinite_royale;
            inf.infinite_level = if inf.is_infinite {
                inf.infinite_level.saturating_add(1).max(1)
            } else {
                1
            };
            inf.is_infinite = true;
            if !match_id.is_empty() {
                inf.last_win_match_id = match_id.clone();
            }
            inf.playlist_id = if playlist_id_raw.is_empty() {
                "Playlist_DefaultSolo".to_string()
            } else {
                playlist_id_raw.clone()
            };
            inf.updated_at = Some(Utc::now());
            let snapshot = inf.clone();
            if let Some(athena) = vault.profiles.get_mut("athena") {
                if let Some(attrs) = athena.stats.get_mut("attributes").and_then(|v| v.as_object_mut()) {
                    attrs.insert(
                        "infinite".to_string(),
                        json!({
                            "isInfinite": snapshot.is_infinite,
                            "infiniteLevel": snapshot.infinite_level,
                            "lastWinMatchId": snapshot.last_win_match_id,
                        }),
                    );
                }
            }
        }
        if let Some(athena) = vault.profiles.get_mut("athena") {
            if let Some(attrs) = athena.stats.get_mut("attributes").and_then(|v| v.as_object_mut()) {
                if gold_bars_delta != 0 {
                    let cur = attrs.get("gold_bars").and_then(|v| v.as_i64()).unwrap_or(0);
                    attrs.insert("gold_bars".to_string(), json!((cur + gold_bars_delta).clamp(0, 5000)));
                }
                if crown_win && req.victory_royale {
                    let cur_crowns = attrs.get("crown_wins").and_then(|v| v.as_u64()).unwrap_or(0);
                    attrs.insert("crown_wins".to_string(), json!(cur_crowns + 1));
                }
            }
        }
        if msk_mythic_cache {
            if let Some(campaign) = vault.profiles.get_mut("campaign") {
                campaign.items.insert(
                    "Schematic:SID_MSK_StormKingsWrath_Mythic".to_string(),
                    McpItem {
                        template_id: "Schematic:SID_MSK_StormKingsWrath_Mythic".to_string(),
                        attributes: json!({ "level": 50, "source": "MythicStormKing" }),
                        quantity: 1,
                    },
                );
                campaign.rvn += 1;
                campaign.command_revision += 1;
            }
        }
        ranked_result = Some(crate::competitive::record_ranked_match(
            vault,
            &playlist_id_raw,
            &match_id,
        ));
        Ok(())
    });

    if !match_id.is_empty() {
        if let Ok(mut pool) = state.server_pool.write() {
            pool.remove(&match_id);
        }
    }

    match updated {
        Ok(vault) => {
            if let Ok(mut hub) = state.social.write() {
                hub.set_presence(&account_id, "online", "", "", "match_reward");
            }
            let _ = state.xmpp_tx.send(xmpp::build_profile_refresh_stanza(
                &account_id,
                "MatchReward",
            ));
            let mut body = serde_json::to_value(reward_res.unwrap()).unwrap_or_default();
            if let Some(obj) = body.as_object_mut() {
                obj.insert("gold_bars_delta".to_string(), json!(gold_bars_delta));
                obj.insert("crown_win_awarded".to_string(), json!(crown_win && req.victory_royale));
                obj.insert("msk_mythic_cache".to_string(), json!(msk_mythic_cache));
                if let Some(passes) = &pass_result {
                    obj.insert("passes".to_string(), passes["passes"].clone());
                }
                if let Some(sprite) = &sprite_result {
                    obj.insert("spritedeck".to_string(), sprite.clone());
                }
                if let Some(ranked) = &ranked_result {
                    obj.insert("ranked".to_string(), ranked.clone());
                    obj.insert("rankedResult".to_string(), ranked.clone());
                    obj.insert("rankUpScreen".to_string(), ranked["rankUpScreen"].clone());
                    obj.insert("rankedDivision".to_string(), ranked["rank"].clone());
                    obj.insert("rankedPlacement".to_string(), ranked["placement"].clone());
                }
                obj.insert(
                    "infinite".to_string(),
                    json!({
                        "isInfinite": vault.infinite_royale.is_infinite,
                        "infiniteLevel": vault.infinite_royale.infinite_level,
                    }),
                );
                if !match_id.is_empty() {
                    obj.insert("reclaimed_match_id".to_string(), json!(match_id));
                }
            }
            (StatusCode::OK, Json(body))
        }
        Err(e) => api_error(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

async fn stw_missions(State(state): State<Arc<AppState>>) -> impl IntoResponse {
    match state.store.get_or_create_account(state.store.primary_account_id(), state.store.primary_display_name()) {
        Ok(vault) => (
            StatusCode::OK,
            Json(json!({
                "powerLevel": vault.stw_power_level,
                "twinePeaksUnlocked": vault.stw_twine_peaks_unlocked,
                "missions": vault.stw_missions
            })),
        ),
        Err(e) => api_error(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

async fn admin_locker_command(
    headers: HeaderMap,
    State(state): State<Arc<AppState>>,
    Json(cmd): Json<AdminLockerCommand>,
) -> impl IntoResponse {
    if let Err(err) = verify_admin_header(&headers) {
        return err;
    }
    let account_id = match &cmd {
        AdminLockerCommand::Grant { account_id, .. }
        | AdminLockerCommand::Revoke { account_id, .. }
        | AdminLockerCommand::Pack { account_id, .. }
        | AdminLockerCommand::Bulk { account_id, .. }
        | AdminLockerCommand::ProgressiveLevel { account_id, .. }
        | AdminLockerCommand::SetVbucks { account_id, .. }
        | AdminLockerCommand::ResetRefundTickets { account_id, .. } => account_id
            .clone()
            .unwrap_or_else(|| state.store.primary_account_id().to_string()),
    };

    let mut summary = String::new();
    let result = state.store.mutate_account(&account_id, |vault| {
        match &cmd {
            AdminLockerCommand::Grant {
                template_id,
                quantity,
                variants,
                ..
            } => {
                if vault.progression_mode == ProgressionMode::UnlockAll {
                    return Err(format!(
                        "{template_id} is already owned (Unlock All mode is active)."
                    ));
                }
                let athena = vault
                    .profiles
                    .get_mut("athena")
                    .ok_or_else(|| "athena profile missing".to_string())?;
                if shop_ai::items_contain_template(&athena.items, template_id) {
                    return Err(format!(
                        "{template_id} is already owned. Duplicate grants are blocked."
                    ));
                }
                athena.items.insert(
                    template_id.clone(),
                    McpItem {
                        template_id: template_id.clone(),
                        attributes: json!({
                            "item_seen": true,
                            "variants": variants.clone().unwrap_or_default(),
                            "granted_by": "System"
                        }),
                        quantity: quantity.unwrap_or(1),
                    },
                );
                athena.rvn += 1;
                athena.command_revision += 1;
                summary = format!("Granted {template_id}");
            }
            AdminLockerCommand::Revoke { template_id, .. } => {
                let athena = vault
                    .profiles
                    .get_mut("athena")
                    .ok_or_else(|| "athena profile missing".to_string())?;
                athena.items.remove(template_id);
                athena.rvn += 1;
                athena.command_revision += 1;
                summary = format!("Revoked {template_id}");
            }
            AdminLockerCommand::Pack { pack_id, .. } => {
                if vault.progression_mode == ProgressionMode::UnlockAll {
                    return Err(format!(
                        "Pack {pack_id} items are already owned (Unlock All mode is active)."
                    ));
                }
                let pack_items = match pack_id.as_str() {
                    "alpha_founders" => vec![
                        "AthenaCharacter:CID_Alpha_OT3_Recon_Specialist",
                        "AthenaCharacter:CID_Alpha_OT6_Outlander_Prototype",
                        "AthenaCharacter:CID_Alpha_OT11_Constructor_Vanguard",
                        "AthenaGlider:Glider_Founder_Umbrella",
                    ],
                    "c5s4_doom" => vec![
                        "AthenaCharacter:CID_C5S4_Doom_Armor",
                        "AthenaCharacter:CID_C5S4_WarMachine_MK2",
                        "AthenaCharacter:CID_C5S4_Gwenpool_Backport",
                        "AthenaSkyDiveContrail:Contrail_C5S4_Latverian_Energy",
                    ],
                    _ => vec![
                        "AthenaCharacter:CID_694_Athena_Commando_M_BananaAgent_Gold",
                        "AthenaCharacter:CID_563_Athena_Commando_M_8Ball",
                    ],
                };
                let athena = vault
                    .profiles
                    .get_mut("athena")
                    .ok_or_else(|| "athena profile missing".to_string())?;
                let mut added: usize = 0;
                let mut skipped: usize = 0;
                for tid in &pack_items {
                    if shop_ai::items_contain_template(&athena.items, tid) {
                        skipped += 1;
                        continue;
                    }
                    athena.items.insert(
                        (*tid).to_string(),
                        McpItem {
                            template_id: (*tid).to_string(),
                            attributes: json!({ "item_seen": true, "pack_id": pack_id }),
                            quantity: 1,
                        },
                    );
                    added += 1;
                }
                if added > 0 {
                    athena.rvn += 1;
                    athena.command_revision += 1;
                }
                summary = format!(
                    "Applied pack {pack_id} ({added} added, {skipped} already owned)"
                );
            }
            AdminLockerCommand::Bulk { template_ids, .. } => {
                if vault.progression_mode == ProgressionMode::UnlockAll {
                    return Err(
                        "All cosmetics are already owned (Unlock All mode is active).".to_string(),
                    );
                }
                let athena = vault
                    .profiles
                    .get_mut("athena")
                    .ok_or_else(|| "athena profile missing".to_string())?;
                let mut added: usize = 0;
                let mut skipped: usize = 0;
                for tid in template_ids {
                    let clean = tid.trim();
                    if clean.is_empty() || shop_ai::items_contain_template(&athena.items, clean) {
                        skipped += 1;
                        continue;
                    }
                    athena.items.insert(
                        clean.to_string(),
                        McpItem {
                            template_id: clean.to_string(),
                            attributes: json!({ "item_seen": true, "bulk_grant": true }),
                            quantity: 1,
                        },
                    );
                    added += 1;
                }
                if added > 0 {
                    athena.rvn += 1;
                    athena.command_revision += 1;
                }
                summary = format!("Bulk granted {added} items ({skipped} already owned)");
            }
            AdminLockerCommand::ProgressiveLevel {
                template_id,
                level,
                ..
            } => {
                let clamped = (*level).min(350);
                if template_id.contains("BananaAgent") || template_id.contains("Peely") {
                    vault.solid_gold_peely_level = clamped;
                } else if template_id.contains("8Ball") {
                    vault.scratched_8ball_percent = clamped.min(100) as u8;
                }
                let athena = vault
                    .profiles
                    .get_mut("athena")
                    .ok_or_else(|| "athena profile missing".to_string())?;
                let stage = if clamped >= 300 {
                    "SolidGold_Level350"
                } else if clamped >= 100 {
                    "100_Scratched"
                } else {
                    "Stage1"
                };
                let variants = vec![VariantSelection {
                    channel: "Progressive".to_string(),
                    active: stage.to_string(),
                    owned: vec!["Stage1".to_string(), stage.to_string()],
                }];
                athena.items.insert(
                    template_id.clone(),
                    McpItem {
                        template_id: template_id.clone(),
                        attributes: json!({
                            "item_seen": true,
                            "progressive_level": clamped,
                            "variants": variants
                        }),
                        quantity: 1,
                    },
                );
                if let Some(attrs) = athena.stats.get_mut("attributes").and_then(|v| v.as_object_mut()) {
                    attrs.insert("solid_gold_peely_level".to_string(), json!(vault.solid_gold_peely_level));
                    attrs.insert("scratched_8ball_percent".to_string(), json!(vault.scratched_8ball_percent));
                }
                athena.rvn += 1;
                athena.command_revision += 1;
                summary = format!("Updated progressive level for {template_id} to {clamped}");
            }
            AdminLockerCommand::SetVbucks { amount, .. } => {
                vault.vbucks = (*amount).max(0);
                if let Some(cc) = vault.profiles.get_mut("common_core") {
                    if let Some(mtx) = cc.items.get_mut("Currency:MtxPurchased") {
                        mtx.quantity = vault.vbucks;
                    }
                    cc.rvn += 1;
                    cc.command_revision += 1;
                }
                summary = format!("Set V-Bucks to {}", vault.vbucks);
            }
            AdminLockerCommand::ResetRefundTickets { tickets, .. } => {
                vault.return_tickets = tickets.unwrap_or(3);
                if let Some(cc) = vault.profiles.get_mut("common_core") {
                    if let Some(attrs) = cc.stats.get_mut("attributes").and_then(|v| v.as_object_mut()) {
                        attrs.insert("refund_credits".to_string(), json!(vault.return_tickets));
                    }
                    cc.rvn += 1;
                    cc.command_revision += 1;
                }
                summary = format!("Reset Return Tickets to {}", vault.return_tickets);
            }
        }
        Ok(())
    });

    match result {
        Ok(vault) => {
            let _ = state.xmpp_tx.send(xmpp::build_profile_refresh_stanza(
                &account_id,
                &summary,
            ));
            (
                StatusCode::OK,
                Json(json!({
                    "ok": true,
                    "summary": summary,
                    "vbucks": vault.vbucks,
                    "returnTickets": vault.return_tickets,
                    "solidGoldPeelyLevel": vault.solid_gold_peely_level,
                    "scratched8BallPercent": vault.scratched_8ball_percent,
                    "progressionMode": vault.progression_mode
                })),
            )
        }
        Err(e) => {
            let status = if e.to_ascii_lowercase().contains("already owned") {
                StatusCode::CONFLICT
            } else {
                StatusCode::BAD_REQUEST
            };
            api_error(status, e)
        }
    }
}

async fn admin_locker_named_action(
    headers: HeaderMap,
    Path(action): Path<String>,
    State(state): State<Arc<AppState>>,
    Json(mut payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    if let Err(err) = verify_admin_header(&headers) {
        return err.into_response();
    }
    if let Some(obj) = payload.as_object_mut() {
        obj.insert("action".to_string(), json!(action));
    }
    match serde_json::from_value::<AdminLockerCommand>(payload) {
        Ok(cmd) => admin_locker_command(headers, State(state), Json(cmd)).await.into_response(),
        Err(e) => api_error(StatusCode::BAD_REQUEST, format!("Invalid admin action payload: {e}")).into_response(),
    }
}

async fn admin_toggle_progression(
    headers: HeaderMap,
    State(state): State<Arc<AppState>>,
    Json(req): Json<AdminModeToggleRequest>,
) -> impl IntoResponse {
    if let Err(err) = verify_admin_header(&headers) {
        return err;
    }
    let account_id = req
        .account_id
        .unwrap_or_else(|| state.store.primary_account_id().to_string());
    match state
        .store
        .switch_progression_mode(&account_id, req.progression_mode)
    {
        Ok(vault) => {
            let _ = state.xmpp_tx.send(xmpp::build_profile_refresh_stanza(
                &account_id,
                "ProgressionMode_Toggle",
            ));
            (
                StatusCode::OK,
                Json(json!({
                    "ok": true,
                    "accountId": vault.account_id,
                    "progressionMode": vault.progression_mode,
                    "athenaItemCount": vault.profiles.get("athena").map(|p| p.items.len()).unwrap_or(0)
                })),
            )
        }
        Err(e) => api_error(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

async fn admin_vault_snapshot(
    headers: HeaderMap,
    State(state): State<Arc<AppState>>,
) -> impl IntoResponse {
    if let Err(err) = verify_admin_header(&headers) {
        return err;
    }
    match state.store.get_or_create_account(state.store.primary_account_id(), state.store.primary_display_name()) {
        Ok(vault) => (StatusCode::OK, Json(serde_json::to_value(vault).unwrap_or_default())),
        Err(e) => api_error(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

async fn get_portal_sync(
    Query(query): Query<HashMap<String, String>>,
    State(state): State<Arc<AppState>>,
) -> impl IntoResponse {
    let account_id = query
        .get("account_id")
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .unwrap_or(state.store.primary_account_id())
        .to_string();
    match state.store.get_or_create_account(&account_id, state.store.primary_display_name()) {
        Ok(vault) => (StatusCode::OK, Json(portal_sync::describe(&account_id, &vault))),
        Err(e) => api_error(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

async fn post_portal_sync(
    headers: HeaderMap,
    State(state): State<Arc<AppState>>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    if let Err(err) = verify_admin_header(&headers) {
        return err;
    }
    let account_id = payload
        .get("account_id")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(state.store.primary_account_id())
        .to_string();
    let requested_display = payload
        .get("displayName")
        .and_then(|v| v.as_str())
        .map(|s| s.trim().trim_start_matches("[EPIC]").trim().to_string())
        .filter(|s| !s.is_empty() && s.len() <= 32);
    let stats_payload = payload.get("stats").cloned();
    let mut profiles_updated = false;
    let updated = state.store.mutate_account(&account_id, |vault| {
        vault.portal_sync = portal_sync::merge_settings(&vault.portal_sync, &payload);
        if let Some(name) = &requested_display {
            vault.display_name = name.clone();
        }
        let mut identity_changed = false;
        if let Some(athena) = vault.profiles.get_mut("athena") {
            if let Some(attrs) = athena.stats.get_mut("attributes").and_then(|v| v.as_object_mut()) {
                if let Some(name) = &requested_display {
                    if attrs.get("displayName").and_then(|v| v.as_str()) != Some(name.as_str()) {
                        attrs.insert("displayName".to_string(), json!(name));
                        identity_changed = true;
                    }
                }
                if let Some(stats) = stats_payload.as_ref() {
                    let wins = stats.get("wins").and_then(|v| v.as_u64());
                    let elims = stats.get("eliminations").and_then(|v| v.as_u64());
                    let matches = stats.get("matchesPlayed").and_then(|v| v.as_u64());
                    if let Some(w) = wins {
                        attrs.insert("wins".to_string(), json!(w));
                        attrs.insert("lifetime_wins".to_string(), json!(w));
                        identity_changed = true;
                    }
                    if let Some(e) = elims {
                        attrs.insert("eliminations".to_string(), json!(e));
                        identity_changed = true;
                    }
                    if let Some(m) = matches {
                        attrs.insert("matches_played".to_string(), json!(m));
                        identity_changed = true;
                    }
                }
            }
            if identity_changed {
                athena.rvn = athena.rvn.saturating_add(1);
                athena.command_revision = athena.command_revision.saturating_add(1);
                athena.updated = Utc::now();
            }
        }
        profiles_updated = identity_changed || profiles_updated;
        profiles_updated = portal_sync::apply_pack_grants(vault, &payload) || profiles_updated;
        profiles_updated = portal_sync::apply_to_profiles(vault) || profiles_updated;
        let banner_icon = payload.get("bannerIcon").and_then(|v| v.as_str()).unwrap_or("");
        let banner_color = payload.get("bannerColor").and_then(|v| v.as_str()).unwrap_or("");
        if (!banner_icon.trim().is_empty() || !banner_color.trim().is_empty())
            && mcp::athena::set_cosmetic_locker_banner(
                vault,
                "CosmeticLocker:cosmeticlocker_athena",
                banner_icon,
                banner_color,
            )
            .is_ok()
        {
            profiles_updated = true;
        }
        Ok(())
    });
    match updated {
        Ok(vault) => {
            if profiles_updated {
                let _ = state.xmpp_tx.send(xmpp::build_profile_refresh_stanza(
                    &account_id,
                    "PortalSync",
                ));
            }
            let mut body = portal_sync::describe(&account_id, &vault);
            if let Some(obj) = body.as_object_mut() {
                obj.insert("profilesUpdated".to_string(), json!(profiles_updated));
            }
            (StatusCode::OK, Json(body))
        }
        Err(e) => api_error(StatusCode::BAD_REQUEST, e),
    }
}

async fn admin_sync_locker(
    headers: HeaderMap,
    State(state): State<Arc<AppState>>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    if let Err(err) = verify_admin_header(&headers) {
        return err.into_response();
    }
    let requested = payload
        .get("account_id")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(state.store.primary_account_id());
    let account_id = canonical_portal_account_id(&state, requested);
    let path = payload
        .get("athena_path")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(StdPath::new)
        .map(StdPath::to_path_buf)
        .or_else(|| {
            std::env::var("PROJECTR_PORTAL_ATHENA_JSON")
                .ok()
                .map(|p| p.trim().to_string())
                .filter(|p| !p.is_empty())
                .map(std::path::PathBuf::from)
        })
        .unwrap_or_else(|| std::path::PathBuf::from("ProjectR_Data/athena.json"));
    let raw = match std::fs::read_to_string(&path) {
        Ok(r) => r,
        Err(e) => {
            return api_error(
                StatusCode::BAD_REQUEST,
                format!("Could not read portal athena.json at {}: {e}", path.display()),
            )
            .into_response()
        }
    };
    let root: serde_json::Value = match serde_json::from_str(&raw) {
        Ok(v) => v,
        Err(e) => {
            return api_error(
                StatusCode::BAD_REQUEST,
                format!("Invalid JSON in {}: {e}", path.display()),
            )
            .into_response()
        }
    };
    let mut report = None;
    let updated = state.store.mutate_account(&account_id, |vault| {
        let r = legacy_importer::replace_athena_from_athena_json(vault, &root)?;
        report = Some(r);
        Ok(())
    });
    match updated {
        Ok(vault) => {
            broadcast_profile_updates(&state, &account_id, &vault, &["athena"], "PortalLockerSync");
            (
                StatusCode::OK,
                Json(json!({
                    "ok": true,
                    "accountId": account_id,
                    "report": report,
                })),
            )
                .into_response()
        }
        Err(e) => api_error(StatusCode::BAD_REQUEST, e).into_response(),
    }
}

async fn admin_import_legacy(
    headers: HeaderMap,
    State(state): State<Arc<AppState>>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    if let Err(err) = verify_admin_header(&headers) {
        return err;
    }
    let account_id = payload
        .get("account_id")
        .and_then(|v| v.as_str())
        .unwrap_or(state.store.primary_account_id())
        .to_string();
    let athena_path = payload.get("athena_path").and_then(|v| v.as_str()).map(StdPath::new);
    let shop_path = payload.get("shop_path").and_then(|v| v.as_str()).map(StdPath::new);

    let mut report = None;
    let updated = state.store.mutate_account(&account_id, |vault| {
        let r = if athena_path.is_some() || shop_path.is_some() {
            legacy_importer::import_legacy_files(vault, athena_path, shop_path)?
        } else {
            legacy_importer::import_legacy_values(
                vault,
                payload.get("athena"),
                payload.get("shop"),
            )?
        };
        report = Some(r);
        Ok(())
    });

    match updated {
        Ok(_) => (
            StatusCode::OK,
            Json(json!({ "ok": true, "accountId": account_id, "report": report })),
        ),
        Err(e) => api_error(StatusCode::BAD_REQUEST, e),
    }
}

async fn stw_claim_rewards(
    State(state): State<Arc<AppState>>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let account_id = payload
        .get("account_id")
        .and_then(|v| v.as_str())
        .unwrap_or(state.store.primary_account_id())
        .to_string();
    let claim_type = payload
        .get("type")
        .and_then(|v| v.as_str())
        .unwrap_or("all")
        .to_string();
    let mut summary_json = json!({});
    let updated = state.store.mutate_account(&account_id, |vault| {
        summary_json = mcp::campaign::claim_daily_stw_rewards(vault, &claim_type);
        Ok(())
    });
    match updated {
        Ok(vault) => {
            let camp_rvn = vault.profiles.get("campaign").map(|p| p.rvn).unwrap_or(1);
            let cc_rvn = vault.profiles.get("common_core").map(|p| p.rvn).unwrap_or(1);
            let _ = state.xmpp_tx.send(xmpp::build_profile_updated_stanza(
                &account_id,
                "campaign",
                camp_rvn,
                "StwClaimDaily",
            ));
            let _ = state.xmpp_tx.send(xmpp::build_profile_updated_stanza(
                &account_id,
                "common_core",
                cc_rvn,
                "StwClaimDaily",
            ));
            (StatusCode::OK, Json(summary_json))
        }
        Err(e) => api_error(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

fn broadcast_profile_updates(
    state: &AppState,
    account_id: &str,
    vault: &AccountVault,
    profiles: &[&str],
    reason: &str,
) {
    for prof in profiles {
        if let Some(p) = vault.profiles.get(*prof) {
            let _ = state.xmpp_tx.send(xmpp::build_profile_updated_stanza(
                account_id,
                prof,
                p.rvn,
                reason,
            ));
        }
    }
    let _ = state
        .xmpp_tx
        .send(xmpp::build_profile_refresh_stanza(account_id, reason));
}

fn is_public_online_mode(state: &AppState) -> bool {
    let mode = state.config.project.mode.trim().to_ascii_lowercase();
    mode.contains("online") || mode.contains("multiplayer")
}

async fn asset_png_get(
    Path((category, template_id)): Path<(String, String)>,
    Query(params): Query<HashMap<String, String>>,
    State(state): State<Arc<AppState>>,
) -> impl IntoResponse {
    let variant = params.get("variant").map(String::as_str);
    match state
        .asset_resolver
        .get_or_fetch_png(&category, &template_id, variant)
        .await
    {
        Ok((bytes, _cache_key)) => {
            let mut headers = HeaderMap::new();
            headers.insert(header::CONTENT_TYPE, "image/png".parse().unwrap());
            headers.insert(
                header::CACHE_CONTROL,
                "public, max-age=31536000, immutable".parse().unwrap(),
            );
            (StatusCode::OK, headers, bytes).into_response()
        }
        Err(e) => api_error(StatusCode::NOT_FOUND, e).into_response(),
    }
}

async fn asset_sync_post(
    headers: HeaderMap,
    State(state): State<Arc<AppState>>,
) -> impl IntoResponse {
    if let Err(err) = verify_admin_header(&headers) {
        return err;
    }
    match state.asset_resolver.sync_manifests().await {
        Ok((indexed, gg_count)) => (
            StatusCode::OK,
            Json(json!({
                "ok": true,
                "indexedCosmetics": indexed,
                "fortniteGgEntries": gg_count
            })),
        ),
        Err(e) => api_error(StatusCode::BAD_GATEWAY, e),
    }
}

async fn asset_search_get(
    Query(params): Query<HashMap<String, String>>,
    State(state): State<Arc<AppState>>,
) -> impl IntoResponse {
    let q = params.get("q").map(String::as_str).unwrap_or("");
    let cat = params.get("category").map(String::as_str);
    // Strictly released cosmetics only — never expose unreleased items
    let clean_only = true;
    let limit = params
        .get("limit")
        .and_then(|v| v.parse::<usize>().ok())
        .unwrap_or(25)
        .clamp(1, 100);
    let results = state.asset_resolver.search_cosmetics(q, cat, clean_only, limit);
    Json(json!({
        "query": q,
        "count": results.len(),
        "items": results
    }))
}

async fn asset_manifest_get(
    Path(template_id): Path<String>,
    Query(params): Query<HashMap<String, String>>,
    State(state): State<Arc<AppState>>,
) -> impl IntoResponse {
    let bare = template_id.split(':').last().unwrap_or(&template_id).trim();
    let bare_lower = bare.to_ascii_lowercase();
    let canonical = services::asset_resolver::resolve_legacy_alias(&bare_lower);
    let variant_tags: Vec<String> = params
        .get("variants")
        .map(|s| s.split(',').map(|t| t.trim().to_string()).collect())
        .unwrap_or_default();
    let found = state
        .asset_resolver
        .search_cosmetics(canonical, None, true, 1)
        .into_iter()
        .find(|e| e.bare_id.eq_ignore_ascii_case(bare) || e.bare_id.eq_ignore_ascii_case(canonical));
    let exclusive_reason = services::asset_resolver::detect_exclusive_with_styles(bare, &variant_tags);
    let gg_id = state.asset_resolver.lookup_gg_id(canonical);
    let category = found
        .as_ref()
        .map(|f| f.category.clone())
        .unwrap_or_else(|| services::asset_resolver::normalize_category_dir(&template_id).to_string());
    (
        StatusCode::OK,
        Json(json!({
            "templateId": template_id,
            "bareId": bare,
            "canonicalId": canonical,
            "category": category,
            "pngUrl": format!("/api/assets/png/{category}/{canonical}"),
            "ggId": gg_id,
            "exclusive": exclusive_reason.is_some(),
            "exclusiveReason": exclusive_reason,
            "manifest": found
        })),
    )
}

async fn projectr_locker_equip(
    State(state): State<Arc<AppState>>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let raw_account = payload
        .get("account_id")
        .and_then(|v| v.as_str())
        .unwrap_or(state.store.primary_account_id())
        .to_string();
    let account_id = if matches!(raw_account.as_str(), "ProjectR_OfflineUser" | "ProjectR_Offline_Account" | "ProjectRUser") {
        state.store.primary_account_id().to_string()
    } else {
        raw_account
    };
    let slot = payload
        .get("slot")
        .or_else(|| payload.get("category"))
        .and_then(|v| v.as_str())
        .unwrap_or("Character")
        .to_string();
    let query = payload
        .get("cosmetic")
        .or_else(|| payload.get("template_id"))
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .to_string();
    if query.is_empty() {
        return api_error(StatusCode::BAD_REQUEST, "cosmetic or template_id is required");
    }
    let slot_index = payload
        .get("slot_index")
        .and_then(|v| v.as_u64())
        .unwrap_or(0) as usize;
    let variant_str = payload.get("variant").and_then(|v| v.as_str()).map(str::trim);

    let normalized_slot = mcp::athena::normalize_slot_name(&slot);
    let cat_filter = match normalized_slot {
        "Character" => Some("outfits"),
        "Backpack" => Some("backblings"),
        "Pickaxe" => Some("pickaxes"),
        "Glider" => Some("gliders"),
        "SkyDiveContrail" => Some("contrails"),
        "Dance" => Some("emotes"),
        "ItemWrap" => Some("wraps"),
        "LoadingScreen" => Some("loading_screens"),
        "MusicPack" => Some("music_packs"),
        "Shoes" => Some("shoes"),
        _ => None,
    };

    let matched = state
        .asset_resolver
        .search_cosmetics(&query, cat_filter, true, 5)
        .into_iter()
        .next()
        .or_else(|| state.asset_resolver.search_cosmetics(&query, None, true, 1).into_iter().next());

    let (resolved_tid, bare_id, display_name, cat_dir, resolved_variant) = if let Some(entry) = matched {
        let var_sel = variant_str.and_then(|vs| {
            entry
                .variants
                .iter()
                .find(|v| v.tag.eq_ignore_ascii_case(vs) || v.name.eq_ignore_ascii_case(vs))
                .map(|v| VariantSelection {
                    channel: v.channel.clone(),
                    active: v.tag.clone(),
                    owned: vec![v.tag.clone()],
                })
        });
        (entry.template_id, entry.bare_id, entry.name, entry.category, var_sel)
    } else {
        let bare = query.split(':').last().unwrap_or(&query).trim();
        let Ok(safe_bare) = services::asset_resolver::sanitize_asset_segment(bare) else {
            return api_error(StatusCode::BAD_REQUEST, "Cosmetic name or template ID not recognized");
        };
        let tid = if query.contains(':') {
            query.clone()
        } else {
            format!("{}:{}", mcp::athena::default_prefix_for_slot(normalized_slot), safe_bare)
        };
        let var_sel = variant_str.filter(|s| !s.is_empty()).map(|s| VariantSelection {
            channel: "Style".to_string(),
            active: s.to_string(),
            owned: vec![s.to_string()],
        });
        (
            tid,
            safe_bare.clone(),
            safe_bare,
            services::asset_resolver::normalize_category_dir(normalized_slot).to_string(),
            var_sel,
        )
    };

    let updated = state.store.mutate_account(&account_id, |vault| {
        let equipped = mcp::athena::apply_slot_to_vault(
            vault,
            "CosmeticLocker:cosmeticlocker_athena",
            normalized_slot,
            &resolved_tid,
            slot_index,
            resolved_variant.clone(),
        )?;
        let _ = mcp::campaign::sync_br_loadout_over_commander(vault, normalized_slot, &equipped, slot_index);
        Ok(())
    });

    match updated {
        Ok(vault) => {
            broadcast_profile_updates(&state, &account_id, &vault, &["athena", "campaign"], "LockerEquip");
            (
                StatusCode::OK,
                Json(json!({
                    "ok": true,
                    "accountId": account_id,
                    "slot": normalized_slot,
                    "slotIndex": slot_index,
                    "templateId": resolved_tid,
                    "bareId": bare_id,
                    "name": display_name,
                    "variant": resolved_variant,
                    "pngUrl": format!("/api/assets/png/{cat_dir}/{bare_id}"),
                })),
            )
        }
        Err(e) => api_error(StatusCode::BAD_REQUEST, e),
    }
}

async fn projectr_locker_grant_all_clean(
    headers: HeaderMap,
    State(state): State<Arc<AppState>>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    if let Err(err) = verify_admin_header(&headers) {
        return err;
    }
    let account_id = payload
        .get("account_id")
        .and_then(|v| v.as_str())
        .unwrap_or(state.store.primary_account_id())
        .to_string();
    let entries = state.asset_resolver.list_clean_template_ids(15000);
    if entries.is_empty() {
        return api_error(
            StatusCode::PRECONDITION_FAILED,
            "Asset manifest cache is empty. Run POST /api/assets/sync first to index clean cosmetics.",
        );
    }
    let mut result_counts = (0usize, 0usize);
    let updated = state.store.mutate_account(&account_id, |vault| {
        result_counts = mcp::athena::grant_all_clean_cosmetics(vault, &entries)?;
        Ok(())
    });
    match updated {
        Ok(vault) => {
            broadcast_profile_updates(&state, &account_id, &vault, &["athena"], "GrantAllClean");
            (
                StatusCode::OK,
                Json(json!({
                    "ok": true,
                    "accountId": account_id,
                    "granted": result_counts.0,
                    "skipped": result_counts.1
                })),
            )
        }
        Err(e) => api_error(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

async fn projectr_locker_convert_hero(
    State(state): State<Arc<AppState>>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let account_id = payload
        .get("account_id")
        .and_then(|v| v.as_str())
        .unwrap_or(state.store.primary_account_id())
        .to_string();
    let hero_id = payload
        .get("hero_id")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let sandbox_mode = !is_public_online_mode(&state);

    let mut converted_tid = String::new();
    let updated = state.store.mutate_account(&account_id, |vault| {
        converted_tid = mcp::athena::convert_stw_hero_to_athena_outfit(vault, &hero_id, sandbox_mode)?;
        Ok(())
    });
    match updated {
        Ok(vault) => {
            broadcast_profile_updates(&state, &account_id, &vault, &["athena"], "ConvertStwHero");
            (
                StatusCode::OK,
                Json(json!({
                    "ok": true,
                    "accountId": account_id,
                    "templateId": converted_tid
                })),
            )
        }
        Err(e) => api_error(StatusCode::FORBIDDEN, e),
    }
}

async fn projectr_locker_presets_list(
    Query(params): Query<HashMap<String, String>>,
    State(state): State<Arc<AppState>>,
) -> impl IntoResponse {
    let account_id = params
        .get("account_id")
        .map(String::as_str)
        .unwrap_or(state.store.primary_account_id());
    match state.store.list_locker_presets(account_id) {
        Ok(presets) => (StatusCode::OK, Json(json!({ "accountId": account_id, "presets": presets }))),
        Err(e) => api_error(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

async fn projectr_locker_presets_action(
    State(state): State<Arc<AppState>>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let account_id = payload
        .get("account_id")
        .and_then(|v| v.as_str())
        .unwrap_or(state.store.primary_account_id())
        .to_string();
    let action = payload
        .get("action")
        .and_then(|v| v.as_str())
        .unwrap_or("save")
        .to_ascii_lowercase();
    let name = payload
        .get("name")
        .and_then(|v| v.as_str())
        .unwrap_or("default")
        .trim()
        .to_string();
    if name.is_empty() || name.len() > 64 {
        return api_error(StatusCode::BAD_REQUEST, "Preset name must be 1-64 chars");
    }

    if action == "save" {
        let vault = match state.store.get_or_create_account(&account_id, state.store.primary_display_name()) {
            Ok(v) => v,
            Err(e) => return api_error(StatusCode::INTERNAL_SERVER_ERROR, e),
        };
        let preset = mcp::athena::snapshot_preset_from_vault(&account_id, &name, &vault);
        if let Err(e) = state.store.save_locker_preset(&preset) {
            return api_error(StatusCode::INTERNAL_SERVER_ERROR, e);
        }
        return (StatusCode::OK, Json(json!({ "ok": true, "action": "save", "preset": preset })));
    }

    if action == "load" {
        let preset = match state.store.load_locker_preset(&account_id, &name) {
            Ok(Some(p)) => p,
            Ok(None) => return api_error(StatusCode::NOT_FOUND, format!("Preset '{name}' not found")),
            Err(e) => return api_error(StatusCode::INTERNAL_SERVER_ERROR, e),
        };
        let updated = state.store.mutate_account(&account_id, |vault| {
            mcp::athena::apply_preset_to_vault(vault, &preset)?;
            if let Some(ref c) = preset.character {
                let _ = mcp::campaign::sync_br_loadout_over_commander(vault, "Character", c, 0);
            }
            Ok(())
        });
        return match updated {
            Ok(vault) => {
                broadcast_profile_updates(&state, &account_id, &vault, &["athena", "campaign"], "PresetLoad");
                (StatusCode::OK, Json(json!({ "ok": true, "action": "load", "preset": preset })))
            }
            Err(e) => api_error(StatusCode::INTERNAL_SERVER_ERROR, e),
        };
    }

    api_error(StatusCode::BAD_REQUEST, "Unsupported preset action (use 'save' or 'load')")
}

async fn projectr_stw_profile_get(
    Query(params): Query<HashMap<String, String>>,
    State(state): State<Arc<AppState>>,
) -> impl IntoResponse {
    let account_id = params
        .get("account_id")
        .map(String::as_str)
        .unwrap_or(state.store.primary_account_id());
    let vault = match state.store.get_or_create_account(account_id, account_id) {
        Ok(v) => v,
        Err(e) => return api_error(StatusCode::INTERNAL_SERVER_ERROR, e),
    };
    let mut snapshot = mcp::campaign::stw_profile_snapshot(&vault);
    let hero_bare = snapshot["commanderHeroBareId"].as_str().unwrap_or("");
    let gg_id = state.asset_resolver.lookup_gg_id(hero_bare);
    let png_url = if !hero_bare.is_empty() {
        format!("/api/assets/png/stw_heroes/{hero_bare}")
    } else {
        "/api/assets/png/outfits/CID_017_Athena_Commando_M".to_string()
    };
    if let Some(obj) = snapshot.as_object_mut() {
        obj.insert("commanderHeroPngUrl".to_string(), json!(png_url));
        obj.insert(
            "commanderHeroOfficialPng".to_string(),
            json!(gg_id.map(|id| format!("https://fortnite.gg/img/items/{id}/icon.png"))),
        );
    }
    (StatusCode::OK, Json(snapshot))
}

async fn projectr_stw_grant_post(
    headers: HeaderMap,
    State(state): State<Arc<AppState>>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    if let Err(err) = verify_admin_header(&headers) {
        return err;
    }
    let account_id = payload
        .get("account_id")
        .and_then(|v| v.as_str())
        .unwrap_or(state.store.primary_account_id())
        .to_string();
    let template_id = payload
        .get("template_id")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let level = payload.get("level").and_then(|v| v.as_u64()).unwrap_or(50) as u32;
    let godroll = payload.get("godroll").and_then(|v| v.as_bool()).unwrap_or(false);

    let mut granted = json!({});
    let updated = state.store.mutate_account(&account_id, |vault| {
        granted = mcp::campaign::grant_stw_item(vault, &template_id, level, godroll)?;
        Ok(())
    });
    match updated {
        Ok(vault) => {
            broadcast_profile_updates(&state, &account_id, &vault, &["campaign"], "StwGrant");
            (StatusCode::OK, Json(json!({ "ok": true, "accountId": account_id, "granted": granted })))
        }
        Err(e) => api_error(StatusCode::BAD_REQUEST, e),
    }
}

async fn projectr_stw_founder_post(
    headers: HeaderMap,
    State(state): State<Arc<AppState>>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    if let Err(err) = verify_admin_header(&headers) {
        return err;
    }
    let account_id = payload
        .get("account_id")
        .and_then(|v| v.as_str())
        .unwrap_or(state.store.primary_account_id())
        .to_string();
    let tier_str = payload
        .get("tier")
        .and_then(|v| v.as_str())
        .unwrap_or("ultimate");
    let Some(tier) = project_r_shared::StwFounderTier::parse(tier_str) else {
        return api_error(StatusCode::BAD_REQUEST, format!("Invalid Founder tier: {tier_str}"));
    };

    let mut summary = json!({});
    let updated = state.store.mutate_account(&account_id, |vault| {
        summary = mcp::campaign::apply_founder_tier(vault, tier)?;
        Ok(())
    });
    match updated {
        Ok(vault) => {
            broadcast_profile_updates(
                &state,
                &account_id,
                &vault,
                &["common_core", "athena", "campaign"],
                "StwFounderGrant",
            );
            (StatusCode::OK, Json(json!({ "ok": true, "accountId": account_id, "founder": summary })))
        }
        Err(e) => api_error(StatusCode::BAD_REQUEST, e),
    }
}

async fn projectr_stw_pickaxes_post(
    State(state): State<Arc<AppState>>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let account_id = payload
        .get("account_id")
        .and_then(|v| v.as_str())
        .unwrap_or(state.store.primary_account_id())
        .to_string();
    let mut count = 0usize;
    let updated = state.store.mutate_account(&account_id, |vault| {
        count = mcp::athena::unlock_stw_pickaxes(vault);
        Ok(())
    });
    match updated {
        Ok(vault) => {
            broadcast_profile_updates(&state, &account_id, &vault, &["athena"], "StwPickaxes");
            (StatusCode::OK, Json(json!({ "ok": true, "accountId": account_id, "pickaxesGranted": count })))
        }
        Err(e) => api_error(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

async fn projectr_stw_banners_post(
    State(state): State<Arc<AppState>>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let account_id = payload
        .get("account_id")
        .and_then(|v| v.as_str())
        .unwrap_or(state.store.primary_account_id())
        .to_string();
    let mut count = 0usize;
    let updated = state.store.mutate_account(&account_id, |vault| {
        count = mcp::athena::unlock_stw_banners(vault);
        Ok(())
    });
    match updated {
        Ok(vault) => {
            broadcast_profile_updates(&state, &account_id, &vault, &["common_core", "athena"], "StwBanners");
            (StatusCode::OK, Json(json!({ "ok": true, "accountId": account_id, "bannersGranted": count })))
        }
        Err(e) => api_error(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

async fn projectr_stw_autosquad_post(
    State(state): State<Arc<AppState>>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let account_id = payload
        .get("account_id")
        .and_then(|v| v.as_str())
        .unwrap_or(state.store.primary_account_id())
        .to_string();
    let mut summary = json!({});
    let updated = state.store.mutate_account(&account_id, |vault| {
        summary = mcp::campaign::autosquad_survivors(vault)?;
        Ok(())
    });
    match updated {
        Ok(vault) => {
            broadcast_profile_updates(&state, &account_id, &vault, &["campaign"], "StwAutosquad");
            (StatusCode::OK, Json(json!({ "ok": true, "accountId": account_id, "autosquad": summary })))
        }
        Err(e) => api_error(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

async fn projectr_stw_backpack_spawn_post(
    headers: HeaderMap,
    State(state): State<Arc<AppState>>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    if is_public_online_mode(&state) {
        if let Err(err) = verify_admin_header(&headers) {
            return err;
        }
    }
    let account_id = payload
        .get("account_id")
        .and_then(|v| v.as_str())
        .unwrap_or(state.store.primary_account_id())
        .to_string();
    let template_id = payload
        .get("template_id")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let quantity = payload.get("quantity").and_then(|v| v.as_i64()).unwrap_or(1);
    let power_level = payload.get("power_level").and_then(|v| v.as_u64()).unwrap_or(130) as u32;
    let element = payload
        .get("element")
        .and_then(|v| v.as_str())
        .unwrap_or("energy")
        .to_string();
    let godroll = payload.get("godroll").and_then(|v| v.as_bool()).unwrap_or(false);

    let mut spawned = json!({});
    let updated = state.store.mutate_account(&account_id, |vault| {
        spawned = mcp::campaign::spawn_theater0_backpack_item(
            vault,
            &template_id,
            quantity,
            power_level,
            &element,
            godroll,
        )?;
        Ok(())
    });
    match updated {
        Ok(vault) => {
            broadcast_profile_updates(&state, &account_id, &vault, &["theater0"], "Theater0Spawn");
            (StatusCode::OK, Json(json!({ "ok": true, "accountId": account_id, "spawned": spawned })))
        }
        Err(e) => api_error(StatusCode::BAD_REQUEST, e),
    }
}

async fn dedicated_server_grant_stw_exclusive_bundle(
    headers: HeaderMap,
    Path(account_id): Path<String>,
    State(state): State<Arc<AppState>>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let existing_online_prog = is_public_online_mode(&state)
        || state
            .store
            .get_account(&account_id)
            .map(|v| v.progression_mode == ProgressionMode::Progression)
            .unwrap_or(false);
    if existing_online_prog {
        if let Err(err) = verify_admin_header(&headers) {
            return err;
        }
    }

    let bundle_key = payload
        .get("bundle")
        .or_else(|| payload.get("bundleKey"))
        .and_then(|v| v.as_str())
        .unwrap_or("founders_ultimate")
        .to_string();

    let custom_perks: Option<Vec<String>> = payload
        .get("perks")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|v| v.as_str().map(ToString::to_string))
                .collect()
        });
    let custom_power_level = payload
        .get("power_level")
        .or_else(|| payload.get("powerLevel"))
        .and_then(|v| v.as_u64())
        .map(|n| n as u32);

    let mut summary = json!({});
    let updated = state.store.mutate_account(&account_id, |vault| {
        let online_prog = is_public_online_mode(&state)
            || vault.progression_mode == ProgressionMode::Progression;
        summary = mcp::campaign::grant_stw_exclusive_bundle(
            vault,
            &bundle_key,
            online_prog,
            custom_perks.as_deref(),
            custom_power_level,
        )?;
        Ok(())
    });

    match updated {
        Ok(vault) => {
            if let Some(bundle_enum) = stw_catalog_filter::StwBundleId::parse(&bundle_key) {
                let items = stw_catalog_filter::items_for_bundle(bundle_enum);
                let resolver = state.asset_resolver.clone();
                tokio::spawn(async move {
                    for item in items {
                        let _ = resolver
                            .fetch_and_cache_stw_png(
                                item.category.as_str(),
                                item.template_id,
                                item.png_url,
                            )
                            .await;
                    }
                });
            }
            broadcast_profile_updates(
                &state,
                &account_id,
                &vault,
                &["campaign", "athena", "common_core"],
                "GrantStwExclusiveBundle",
            );
            (
                StatusCode::OK,
                Json(json!({
                    "ok": true,
                    "accountId": account_id,
                    "result": summary
                })),
            )
        }
        Err(e) => api_error(StatusCode::BAD_REQUEST, e),
    }
}

#[derive(Deserialize)]
struct StwExclusivesListQuery {
    category: Option<String>,
}

async fn projectr_stw_exclusives_list(
    Query(q): Query<StwExclusivesListQuery>,
) -> impl IntoResponse {
    let cat = q
        .category
        .as_deref()
        .and_then(stw_catalog_filter::StwExclusiveCategory::parse);
    let items: Vec<_> = stw_catalog_filter::filtered_retail_catalog(cat)
        .into_iter()
        .map(|item| {
            json!({
                "templateId": item.template_id,
                "weaponId": item.weapon_id,
                "name": item.name,
                "category": item.category.as_str(),
                "targetProfile": item.target_profile,
                "rarity": item.rarity,
                "editionOrSource": item.edition_or_source,
                "isSchematic": item.is_schematic,
                "tags": item.tags,
                "defaultPerks": item.default_perks,
                "vfxProfile": item.vfx_profile,
                "pngUrl": item.png_url
            })
        })
        .collect();
    (
        StatusCode::OK,
        Json(json!({
            "ok": true,
            "count": items.len(),
            "items": items,
            "evolutionPaths": stw_catalog_filter::evolution_path_json()
        })),
    )
}

async fn projectr_stw_max_inventory(
    headers: HeaderMap,
    State(state): State<Arc<AppState>>,
    Json(mut req): Json<stw::max_inventory::StwMaxInventoryRequest>,
) -> impl IntoResponse {
    let account_id = req
        .account_id
        .clone()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| state.store.primary_account_id().to_string());
    if req.build_version.is_none() {
        req.build_version = Some(extract_client_version(&headers, &state));
    }
    let mut summary = json!({});
    let updated = state.store.mutate_account(&account_id, |vault| {
        summary = stw::max_inventory::apply_stw_max_inventory(vault, &req)?;
        Ok(())
    });
    match updated {
        Ok(vault) => {
            broadcast_profile_updates(
                &state,
                &account_id,
                &vault,
                &[
                    "campaign",
                    "theater0",
                    "outpost0",
                    "collection_book_schematics0",
                    "collection_book_people0",
                ],
                "StwMaxInventory",
            );
            (StatusCode::OK, Json(summary))
        }
        Err(e) => api_error(StatusCode::BAD_REQUEST, e),
    }
}

async fn projectr_stw_reset_inventory(
    State(state): State<Arc<AppState>>,
    body: Option<Json<serde_json::Value>>,
) -> impl IntoResponse {
    let payload = body.map(|b| b.0).unwrap_or_else(|| json!({}));
    let account_id = payload
        .get("accountId")
        .or_else(|| payload.get("account_id"))
        .and_then(|v| v.as_str())
        .filter(|s| !s.trim().is_empty())
        .unwrap_or(state.store.primary_account_id())
        .to_string();
    let mut summary = json!({});
    let updated = state.store.mutate_account(&account_id, |vault| {
        summary = stw::max_inventory::reset_stw_inventory(vault);
        Ok(())
    });
    match updated {
        Ok(vault) => {
            broadcast_profile_updates(
                &state,
                &account_id,
                &vault,
                &[
                    "campaign",
                    "theater0",
                    "outpost0",
                    "collection_book_schematics0",
                    "collection_book_people0",
                ],
                "StwResetInventory",
            );
            (StatusCode::OK, Json(summary))
        }
        Err(e) => api_error(StatusCode::BAD_REQUEST, e),
    }
}

async fn projectr_stw_drop_pack(
    State(state): State<Arc<AppState>>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let account_id = payload
        .get("accountId")
        .or_else(|| payload.get("account_id"))
        .and_then(|v| v.as_str())
        .filter(|s| !s.trim().is_empty())
        .unwrap_or(state.store.primary_account_id())
        .to_string();
    let preset = payload
        .get("preset")
        .and_then(|v| v.as_str())
        .unwrap_or("all")
        .to_string();
    let mut summary = json!({});
    let updated = state.store.mutate_account(&account_id, |vault| {
        summary = stw::max_inventory::apply_stw_drop_pack(vault, &preset)?;
        Ok(())
    });
    match updated {
        Ok(vault) => {
            broadcast_profile_updates(
                &state,
                &account_id,
                &vault,
                &["theater0"],
                "StwDropPack",
            );
            (StatusCode::OK, Json(summary))
        }
        Err(e) => api_error(StatusCode::BAD_REQUEST, e),
    }
}

async fn projectr_stw_summary_card_png(
    Path(raw_account_id): Path<String>,
    State(state): State<Arc<AppState>>,
) -> impl IntoResponse {
    let account_id = raw_account_id
        .trim_end_matches(".png")
        .trim()
        .to_string();
    let vault = match state.store.get_or_create_account(&account_id, state.store.primary_display_name()) {
        Ok(v) => v,
        Err(e) => return (StatusCode::INTERNAL_SERVER_ERROR, [(header::CONTENT_TYPE, "text/plain")], e.into_bytes()).into_response(),
    };
    match stw::summary_card::render_stw_summary_card_png(&vault) {
        Ok(bytes) => (
            StatusCode::OK,
            [(header::CONTENT_TYPE, "image/png")],
            bytes,
        )
            .into_response(),
        Err(e) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            [(header::CONTENT_TYPE, "text/plain")],
            e.into_bytes(),
        )
            .into_response(),
    }
}

async fn projectr_stw_exclusives_inspect(Path(item_id): Path<String>) -> impl IntoResponse {
    if let Some(item) = stw_catalog_filter::inspect_stw_item(&item_id) {
        (
            StatusCode::OK,
            Json(json!({
                "ok": true,
                "item": {
                    "templateId": item.template_id,
                    "weaponId": item.weapon_id,
                    "name": item.name,
                    "category": item.category.as_str(),
                    "targetProfile": item.target_profile,
                    "rarity": item.rarity,
                    "editionOrSource": item.edition_or_source,
                    "isSchematic": item.is_schematic,
                    "tags": item.tags,
                    "defaultPerks": item.default_perks,
                    "vfxProfile": item.vfx_profile,
                    "pngUrl": item.png_url,
                    "evolutionPaths": stw_catalog_filter::evolution_path_json()
                }
            })),
        )
    } else {
        api_error(
            StatusCode::NOT_FOUND,
            format!("Verified retail STW item not found or excluded by filter: {item_id}"),
        )
    }
}

async fn projectr_stw_exclusives_grant(
    headers: HeaderMap,
    State(state): State<Arc<AppState>>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let account_id = payload
        .get("account_id")
        .or_else(|| payload.get("accountId"))
        .and_then(|v| v.as_str())
        .unwrap_or(state.store.primary_account_id())
        .to_string();
    dedicated_server_grant_stw_exclusive_bundle(
        headers,
        Path(account_id),
        State(state),
        Json(payload),
    )
    .await
}

async fn projectr_stw_max_sandbox(
    headers: HeaderMap,
    State(state): State<Arc<AppState>>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    if let Err(err) = verify_admin_header(&headers) {
        return err.into_response();
    }
    let account_id = payload
        .get("account_id")
        .or_else(|| payload.get("accountId"))
        .and_then(|v| v.as_str())
        .unwrap_or(state.store.primary_account_id())
        .to_string();
    let include_modded = payload
        .get("includeModdedSandbox")
        .or_else(|| payload.get("include_modded"))
        .and_then(|v| v.as_bool())
        .unwrap_or(true);

    let mut result_json = json!({});
    let updated = state.store.mutate_account(&account_id, |vault| {
        let online_prog = is_public_online_mode(&state)
            || vault.progression_mode == ProgressionMode::Progression;
        result_json = mcp::campaign::max_stw_sandbox_vault(vault, include_modded, online_prog)?;
        Ok(())
    });
    match updated {
        Ok(vault) => {
            broadcast_profile_updates(
                &state,
                &account_id,
                &vault,
                &["campaign", "athena", "common_core", "theater0"],
                "MaxStwSandboxVault",
            );
            (StatusCode::OK, Json(result_json)).into_response()
        }
        Err(e) => api_error(StatusCode::BAD_REQUEST, e).into_response(),
    }
}

async fn asset_stw_png_get(
    Path((category, template_id)): Path<(String, String)>,
    State(state): State<Arc<AppState>>,
) -> impl IntoResponse {
    let Some(item) = stw_catalog_filter::inspect_stw_item(&template_id) else {
        return (
            StatusCode::NOT_FOUND,
            Json(json!({ "error": "STW item not found in verified catalog" })),
        )
            .into_response();
    };
    match state
        .asset_resolver
        .fetch_and_cache_stw_png(&category, item.template_id, item.png_url)
        .await
    {
        Ok((bytes, _rel_key)) => (
            StatusCode::OK,
            [
                (header::CONTENT_TYPE, "image/png"),
                (header::CACHE_CONTROL, "public, max-age=86400"),
                (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
            ],
            axum::body::Body::from(bytes),
        )
            .into_response(),
        Err(err) => (
            StatusCode::BAD_GATEWAY,
            Json(json!({ "error": format!("Failed caching STW PNG ({template_id}): {err}") })),
        )
            .into_response(),
    }
}

async fn shield_post_telemetry(
    headers: HeaderMap,
    State(state): State<Arc<AppState>>,
    Json(mut event): Json<ShieldTelemetryEvent>,
) -> impl IntoResponse {
    if let Err(err) = verify_admin_header(&headers) {
        return err;
    }
    if event.event_id.is_empty() {
        event.event_id = Uuid::new_v4().to_string();
    }
    if let Err(e) = state.store.record_shield_event(&event) {
        return api_error(StatusCode::INTERNAL_SERVER_ERROR, e);
    }
    (StatusCode::OK, Json(json!({ "ok": true, "eventId": event.event_id })))
}

async fn shield_status(State(state): State<Arc<AppState>>) -> impl IntoResponse {
    let events = state.store.list_shield_events().unwrap_or_default();
    let report = ShieldIntegrityReport {
        shield_version: "ProjectR-Shield v31.40".to_string(),
        offline_isolated: state.config.shield.enforce_loopback_only,
        bound_endpoints: vec![
            format!("http://{}", state.config.http_addr()),
            format!("ws://{}", state.config.xmpp_addr()),
            format!("http://{}", state.config.admin_addr()),
            format!("udp://{} (tick={})", state.config.gameserver_addr(), state.config.network.net_tick_rate),
        ],
        total_events: events.len(),
        last_event: events.into_iter().next().or_else(|| {
            Some(ShieldTelemetryEvent {
                event_id: "boot_nominal".to_string(),
                timestamp: Utc::now(),
                process_name: "ProjectR-Backend.exe".to_string(),
                loopback_verified: true,
                hook_integrity_ok: true,
                gameserver_tick_rate: state.config.network.net_tick_rate,
                status: ShieldStatus::Nominal,
                message: "Strict 127.0.0.1 loopback isolation verified.".to_string(),
            })
        }),
    };
    Json(report)
}

async fn list_supported_seasons(State(state): State<Arc<AppState>>) -> impl IntoResponse {
    let active = state
        .active_build_version
        .read()
        .map(|g| g.clone())
        .unwrap_or_else(|_| state.config.project.build_version.clone());
    Json(json!({
        "activeVersion": active,
        "activeSeasonNum": season_num_from_version(&active),
        "minSupportedVersion": "OT1",
        "maxSupportedVersion": "44.10",
        "presets": supported_season_presets()
    }))
}

async fn list_supported_platforms(State(state): State<Arc<AppState>>) -> impl IntoResponse {
    let current = state
        .target_device
        .read()
        .map(|g| *g)
        .unwrap_or(state.config.platform.target_device);
    let host_ip = effective_advertised_host(&state);
    let platforms: Vec<_> = TargetDevicePlatform::all()
        .iter()
        .map(|p| {
            json!({
                "id": p.id(),
                "label": p.label(),
                "requires_lan_bridge": p.requires_lan_bridge(),
                "delivery": p.delivery_method(),
            })
        })
        .collect();
    Json(json!({
        "activePlatform": current,
        "activePlatformId": current.id(),
        "lanHostIp": host_ip,
        "lanBridgeEnabled": state.config.platform.lan_bridge_enabled || current.requires_lan_bridge(),
        "engineIniPreview": generate_device_engine_ini(
            &host_ip,
            state.config.network.http_eos_port,
            state.config.network.xmpp_ws_port
        ),
        "platforms": platforms
    }))
}

async fn admin_set_season(
    headers: HeaderMap,
    State(state): State<Arc<AppState>>,
    Json(req): Json<AdminSeasonRequest>,
) -> impl IntoResponse {
    if let Err(err) = verify_admin_header(&headers) {
        return err;
    }
    if !is_supported_build_version(&req.build_version) {
        return api_error(
            StatusCode::BAD_REQUEST,
            format!("Build version '{}' is outside supported range (OT1 - v44.10).", req.build_version),
        );
    }
    if let Ok(mut guard) = state.active_build_version.write() {
        *guard = req.build_version.clone();
    }
    let season_num = season_num_from_version(&req.build_version);
    let account_id = req
        .account_id
        .unwrap_or_else(|| state.store.primary_account_id().to_string());
    let _ = state.store.mutate_account(&account_id, |vault| {
        if let Some(athena) = vault.profiles.get_mut("athena") {
            athena.version = req.build_version.clone();
            if let Some(attrs) = athena.stats.get_mut("attributes").and_then(|v| v.as_object_mut()) {
                attrs.insert("season_num".to_string(), json!(season_num));
            }
            athena.rvn += 1;
        }
        Ok(())
    });
    let _ = state.xmpp_tx.send(xmpp::build_profile_refresh_stanza(
        &account_id,
        &format!("SeasonSwitch_{}", req.build_version),
    ));
    (
        StatusCode::OK,
        Json(json!({
            "ok": true,
            "activeVersion": req.build_version,
            "seasonNum": season_num
        })),
    )
}

async fn get_launcher_remote(State(state): State<Arc<AppState>>) -> impl IntoResponse {
    match state.remote_launcher.read() {
        Ok(guard) => (StatusCode::OK, Json(serde_json::to_value(&*guard).unwrap_or_default())),
        Err(_) => api_error(StatusCode::INTERNAL_SERVER_ERROR, "Launcher state lock poisoned"),
    }
}

async fn post_launcher_remote(
    headers: HeaderMap,
    State(state): State<Arc<AppState>>,
    Json(req): Json<LauncherRemoteRequest>,
) -> impl IntoResponse {
    if let Err(err) = verify_admin_header(&headers) {
        return err;
    }
    if let Some(ref ver) = req.build_version {
        if !is_supported_build_version(ver) {
            return api_error(
                StatusCode::BAD_REQUEST,
                format!("Build version '{ver}' is outside supported range (OT1 - v44.10)."),
            );
        }
        if let Ok(mut ver_guard) = state.active_build_version.write() {
            *ver_guard = ver.clone();
        }
    }

    let snapshot = {
        let Ok(mut guard) = state.remote_launcher.write() else {
            return api_error(StatusCode::INTERNAL_SERVER_ERROR, "Launcher state lock poisoned");
        };
        if let Some(action) = req.action {
            let trimmed = action.trim().to_ascii_lowercase();
            guard.pending_action = match trimmed.as_str() {
                "clear" | "ack" | "" => None,
                "launch" | "stop" | "prepare" | "backport" | "scan_creative" | "apply_settings" | "detect_version" | "export_device" => Some(trimmed),
                other => {
                    return api_error(
                        StatusCode::BAD_REQUEST,
                        format!("Unsupported launcher action: {other}"),
                    );
                }
            };
        }
        if let Some(ver) = req.build_version {
            guard.build_version = ver;
        }
        if let Some(pl) = req.playlist_id {
            guard.playlist_id = pl;
        }
        if let Some(bots) = req.bot_count {
            guard.bot_count = bots.min(99);
        }
        if let Some(gs) = req.inject_gameserver {
            guard.inject_gameserver = gs;
        }
        if let Some(active) = req.session_active {
            guard.session_active = active;
        }
        if let Some(folder) = req.build_folder {
            let clean = folder.trim().to_string();
            if !clean.is_empty() {
                guard.build_folder = Some(clean);
            }
        }
        if let Some(paks) = req.pak_source_path {
            let clean = paks.trim().to_string();
            if !clean.is_empty() {
                guard.pak_source_path = Some(clean);
            }
        }
        if let Some(who) = req.requested_by {
            guard.last_requested_by = Some(who);
        }
        guard.updated_at = Utc::now();
        guard.clone()
    };

    if let Some(device) = req.target_device {
        if let Ok(mut dev_guard) = state.target_device.write() {
            *dev_guard = device;
        }
    }
    if let Some(ref ip) = req.lan_host_ip {
        if is_private_lan_ipv4(ip) {
            if let Ok(mut ip_guard) = state.lan_host_ip.write() {
                *ip_guard = ip.trim().to_string();
            }
        }
    }

    let current_device = state
        .target_device
        .read()
        .map(|g| *g)
        .unwrap_or(state.config.platform.target_device);
    let mut out = serde_json::to_value(snapshot).unwrap_or_default();
    if let Some(obj) = out.as_object_mut() {
        obj.insert("target_device".to_string(), json!(current_device));
        obj.insert("lan_host_ip".to_string(), json!(effective_advertised_host(&state)));
    }
    (StatusCode::OK, Json(out))
}

async fn oauth_verify(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
) -> impl IntoResponse {
    let token_and_session = headers
        .get(header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.strip_prefix("Bearer "))
        .and_then(|token| access_token_session(&state, token).map(|sess| (token, sess)));
    let Some((token, session)) = token_and_session else {
        return (StatusCode::UNAUTHORIZED, Json(json!({"error":"Unauthorized"})));
    };
    let Some(expires_at_string) = chrono::DateTime::<Utc>::from_timestamp(session.expires_at, 0)
        .map(|value| value.to_rfc3339())
    else {
        return api_error(StatusCode::INTERNAL_SERVER_ERROR, "Token service unavailable");
    };
    let display = state
        .store
        .get_or_create_account(&session.account_id, state.store.primary_display_name())
        .map(|v| v.display_name)
        .unwrap_or_else(|_| state.store.primary_display_name().to_string());
    (
        StatusCode::OK,
        Json(json!({
        "token": token,
        "session_id": "projectr_session_v1",
        "token_type": "bearer",
        "client_id": "projectr_client",
        "internal_client": true,
        "client_service": "fortnite",
        "account_id": session.account_id,
        "expires_in": session.expires_at.saturating_sub(Utc::now().timestamp()),
        "expires_at": expires_at_string,
        "auth_method": "password",
        "display_name": display,
        "app": "fortnite",
        "in_app_id": session.account_id
        })),
    )
}

async fn oauth_kill_sessions() -> impl IntoResponse {
    StatusCode::NO_CONTENT
}

async fn account_query(State(state): State<Arc<AppState>>) -> impl IntoResponse {
    let vault = state
        .store
        .get_or_create_account(state.store.primary_account_id(), state.store.primary_display_name())
        .ok();
    let display = vault
        .map(|v| v.display_name)
        .unwrap_or_else(|| state.store.primary_display_name().to_string());
    Json(json!([{
        "id": state.store.primary_account_id(),
        "displayName": display,
        "externalAuths": {}
    }]))
}

async fn waitingroom_stub() -> impl IntoResponse {
    StatusCode::NO_CONTENT
}

async fn enabled_features_stub() -> impl IntoResponse {
    Json(json!([]))
}

async fn try_play_on_platform() -> impl IntoResponse {
    (StatusCode::OK, "true")
}

async fn grant_access_stub() -> impl IntoResponse {
    StatusCode::NO_CONTENT
}

async fn eula_stub() -> impl IntoResponse {
    Json(json!({}))
}

async fn cloudstorage_user() -> impl IntoResponse {
    Json(json!([]))
}

async fn cloudstorage_system_config() -> impl IntoResponse {
    Json(json!({
        "lastUpdated": Utc::now(),
        "disableV2": true,
        "isAuthenticated": true,
        "enumerateFilesPath": "/api/cloudstorage/system",
        "transports": {
            "McpProxyTransport": {
                "name": "McpProxyTransport",
                "type": "ProxyStreamingFile",
                "appName": "fortnite",
                "isEnabled": false,
                "isRequired": false,
                "isPrimary": true,
                "timeoutSeconds": 30,
                "priority": 10
            }
        }
    }))
}

async fn calendar_timeline(headers: HeaderMap, State(state): State<Arc<AppState>>) -> impl IntoResponse {
    let client_ver = extract_client_version(&headers, &state);
    let season_num = season_num_from_version(&client_ver);
    let lobby_event = format!("LobbySeason{season_num}");
    let mut active_events = vec![
        json!({
            "eventType": format!("EventFlag.Season{season_num}"),
            "activeUntil": "2099-12-31T23:59:59.999Z",
            "activeSince": "2018-01-01T00:00:00.000Z"
        }),
        json!({
            "eventType": format!("EventFlag.{lobby_event}"),
            "activeUntil": "2099-12-31T23:59:59.999Z",
            "activeSince": "2018-01-01T00:00:00.000Z"
        }),
    ];

    if let Ok(tl) = state.dataminer.timeline.read() {
        for (event_name, st) in &tl.events {
            if st.active {
                active_events.push(json!({
                    "eventType": format!("EventFlag.{event_name}"),
                    "activeUntil": st.active_until.map(|u| u.to_rfc3339()).unwrap_or_else(|| "2099-12-31T23:59:59.999Z".to_string()),
                    "activeSince": st.active_since.map(|s| s.to_rfc3339()).unwrap_or_else(|| "2018-01-01T00:00:00.000Z".to_string()),
                }));
            }
        }
    }

    Json(json!({
        "channels": {
            "client-matchmaking": {
                "states": [],
                "cacheExpire": "2099-12-31T23:59:59.999Z"
            },
            "client-events": {
                "states": [{
                    "validFrom": "2018-01-01T00:00:00.000Z",
                    "activeEvents": active_events,
                    "state": {
                        "activeStorefronts": [],
                        "eventNamedWeights": {},
                        "seasonNumber": season_num,
                        "seasonTemplateId": format!("AthenaSeason:athenaseason{season_num}"),
                        "matchXpBonusPoints": 0,
                        "seasonBegin": "2018-01-01T00:00:00Z",
                        "seasonEnd": "2099-12-31T23:59:59Z",
                        "seasonDisplayedEnd": "2099-12-31T23:59:59Z",
                        "weeklyStoreEnd": "2099-12-31T23:59:59Z",
                        "dailyStoreEnd": "2099-12-31T23:59:59Z"
                    }
                }],
                "cacheExpire": "2099-12-31T23:59:59.999Z"
            }
        },
        "eventsTimeOffsetHrs": 0,
        "cacheIntervalMins": 15,
        "currentTime": Utc::now()
    }))
}

async fn friends_list_empty() -> impl IntoResponse {
    Json(json!([]))
}

fn social_cosmetic_entry(state: &AppState, template_id: &str) -> serde_json::Value {
    let raw = template_id.trim();
    if raw.is_empty() {
        return serde_json::Value::Null;
    }
    let bare = raw.split(':').last().unwrap_or(raw).trim();
    let bare_lower = bare.to_ascii_lowercase();
    let canonical = services::asset_resolver::resolve_legacy_alias(&bare_lower).to_string();
    let category_dir = services::asset_resolver::normalize_category_dir(raw);
    let manifest = state
        .asset_resolver
        .search_cosmetics(&canonical, None, false, 1)
        .into_iter()
        .find(|m| m.bare_id.eq_ignore_ascii_case(bare) || m.bare_id.eq_ignore_ascii_case(&canonical));
    let gg_id = state.asset_resolver.lookup_gg_id(&canonical);
    let local_url = format!("/api/assets/png/{category_dir}/{canonical}");
    let official_url = gg_id
        .as_ref()
        .map(|id| format!("https://fortnite.gg/img/items/{id}/icon.png"))
        .or_else(|| manifest.as_ref().and_then(|m| m.source_png_url.clone()))
        .or_else(|| {
            if category_dir != "jam_tracks" {
                Some(format!("https://fortnite-api.com/images/cosmetics/br/{canonical}/icon.png"))
            } else {
                None
            }
        });
    let name = manifest
        .as_ref()
        .map(|m| m.name.clone())
        .filter(|n| !n.trim().is_empty())
        .unwrap_or_else(|| {
            bare.trim_start_matches("CID_")
                .trim_start_matches("BID_")
                .trim_start_matches("EID_")
                .replace('_', " ")
        });
    json!({
        "templateId": raw,
        "bareId": bare,
        "name": name,
        "category": category_dir,
        "iconUrl": local_url,
        "officialIconUrl": official_url,
        "pngUrl": local_url,
    })
}

fn social_equipped_cosmetics(state: &AppState, vault: &AccountVault) -> serde_json::Value {
    let mut cosmetics = serde_json::Map::new();
    let mut banner_icon = String::new();
    let mut banner_color = String::new();
    if let Some(athena) = vault.profiles.get("athena") {
        if let Some(attrs) = athena.stats.get("attributes") {
            banner_icon = attrs.get("banner_icon").and_then(|v| v.as_str()).unwrap_or("").to_string();
            banner_color = attrs.get("banner_color").and_then(|v| v.as_str()).unwrap_or("").to_string();
        }
        if let Some(locker) = athena.items.get("CosmeticLocker:cosmeticlocker_athena") {
            if let Some(slots) = locker
                .attributes
                .get("locker_slots_data")
                .and_then(|v| v.get("slots"))
                .and_then(|v| v.as_object())
            {
                for (slot_name, slot_value) in slots {
                    let first = slot_value
                        .get("items")
                        .and_then(|v| v.as_array())
                        .and_then(|arr| arr.first())
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .trim();
                    if first.is_empty() {
                        continue;
                    }
                    let lower = slot_name.to_ascii_lowercase();
                    let key = match lower.as_str() {
                        "character" => "character",
                        "backpack" => "backpack",
                        "pickaxe" => "pickaxe",
                        "glider" => "glider",
                        "skydivecontrail" => "contrail",
                        "dance" => "emote",
                        "itemwrap" => "wrap",
                        "musicpack" => "musicPack",
                        "loadingscreen" => "loadingScreen",
                        "shoes" | "kicks" => "shoes",
                        "carbody" => "vehicle",
                        "guitar" | "bass" | "drums" | "keyboard" | "microphone" => "instrument",
                        "jamtrack" => "jamTrack",
                        other if other.contains("companion") || other.contains("sidekick") || other.contains("pet") => "companion",
                        _ => continue,
                    };
                    if cosmetics.contains_key(key) {
                        continue;
                    }
                    let entry = social_cosmetic_entry(state, first);
                    if !entry.is_null() {
                        cosmetics.insert(key.to_string(), entry);
                    }
                }
            }
        }
    }
    // Fallback: equipped shoes / sidekick when the locker uses older slot names.
    if !cosmetics.contains_key("shoes") {
        if let Some(entry) = vault
            .profiles
            .get("athena")
            .and_then(|p| p.items.values().find(|item| item.template_id.to_ascii_lowercase().starts_with("cosmeticshoes:") || item.template_id.to_ascii_lowercase().starts_with("athenashoes:")))
            .map(|item| social_cosmetic_entry(state, &item.template_id))
        {
            if !entry.is_null() {
                cosmetics.insert("shoes".to_string(), entry);
            }
        }
    }
    if !cosmetics.contains_key("companion") {
        if let Some(entry) = vault
            .profiles
            .get("athena")
            .and_then(|p| p.items.values().find(|item| {
                let tid = item.template_id.to_ascii_lowercase();
                tid.starts_with("cosmeticcompanion:") || tid.starts_with("athenapetcarrier:")
            }))
            .map(|item| social_cosmetic_entry(state, &item.template_id))
        {
            if !entry.is_null() {
                cosmetics.insert("companion".to_string(), entry);
            }
        }
    }
    let avatar = cosmetics
        .get("character")
        .map(|c| {
            let local = c.get("iconUrl").cloned().unwrap_or(serde_json::Value::Null);
            let official = c.get("officialIconUrl").cloned().unwrap_or(serde_json::Value::Null);
            json!({ "local": local, "official": official })
        })
        .unwrap_or(serde_json::Value::Null);
    cosmetics.insert("bannerIcon".to_string(), json!(banner_icon));
    cosmetics.insert("bannerColor".to_string(), json!(banner_color));
    cosmetics.insert("avatarUrl".to_string(), avatar["local"].clone());
    cosmetics.insert("avatarOfficialUrl".to_string(), avatar["official"].clone());
    serde_json::Value::Object(cosmetics)
}

fn social_profile_with_presence(
    state: &AppState,
    account_id: &str,
    presence: &(String, String, String),
) -> serde_json::Value {
    let vault = state
        .store
        .get_or_create_account(account_id, account_id)
        .unwrap_or_else(|_| {
            catalog::build_default_vault(
                account_id,
                account_id,
                state.config.project.progression_mode,
                state.config.economy.starting_vbucks,
                state.config.economy.starting_return_tickets,
            )
        });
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
    let ranked = crate::competitive::resolve_rank(&vault);
    let ranked_placement = crate::competitive::resolve_placement(&vault);
    let cosmetics = social_equipped_cosmetics(state, &vault);
    let avatar = cosmetics.get("avatarUrl").cloned().unwrap_or(serde_json::Value::Null);
    let avatar_official = cosmetics
        .get("avatarOfficialUrl")
        .cloned()
        .unwrap_or(serde_json::Value::Null);
    let (status, playlist_id, match_id) = presence.clone();
    let online = status != "offline";
    json!({
        "accountId": vault.account_id,
        "displayName": vault.display_name,
        "online": online,
        "status": status,
        "playlistId": playlist_id,
        "matchId": match_id,
        "accountLevel": vault.battle_pass_level,
        "level": vault.battle_pass_level,
        "xp": vault.xp,
        "battleStars": vault.battle_stars,
        "passLevel": vault.lobby.passes.infinite.level,
        "infinite": {
            "isInfinite": vault.infinite_royale.is_infinite,
            "infiniteLevel": vault.infinite_royale.infinite_level,
        },
        "stats": {
            "accountLevel": vault.battle_pass_level,
            "wins": wins,
            "lifetimeWins": wins,
            "eliminations": eliminations,
            "matchesPlayed": matches,
            "kdRatio": (kd * 100.0).round() / 100.0,
            "winRatePercent": (win_rate * 10.0).round() / 10.0,
            "crownWins": crowns,
            "rankedDivision": ranked,
            "rankedRank": ranked,
            "rankedPlacement": ranked_placement,
            "arenaHype": crate::competitive::LEGACY_ARENA_HYPE,
            "arenaDivision": crate::competitive::LEGACY_ARENA_DIVISION,
            "arenaDivisionLabel": crate::competitive::LEGACY_ARENA_DIVISION_LABEL,
            "competePoints": vault.lobby.compete_scores.iter().map(|s| s.points).sum::<u32>(),
        },
        "cosmetics": cosmetics,
        "iconUrl": avatar,
        "officialIconUrl": avatar_official,
    })
}

/// Mark `account_id` online, remember its display name and persist the graph.
fn social_touch(state: &AppState, account_id: &str, source: &str) {
    if !friends::valid_account_id(account_id) {
        return;
    }
    let name = state
        .store
        .get_or_create_account(account_id, account_id)
        .map(|v| v.display_name)
        .unwrap_or_else(|_| state.social.read().map(|h| h.display_name(account_id)).unwrap_or_else(|_| account_id.to_string()));
    if let Ok(mut hub) = state.social.write() {
        hub.note_name(account_id, &name);
        hub.heartbeat(account_id, source);
        let _ = hub.save(&state.store);
    }
}

fn social_result(result: Result<serde_json::Value, String>) -> (StatusCode, Json<serde_json::Value>) {
    match result {
        Ok(value) => (StatusCode::OK, Json(value)),
        Err(e) => api_error(StatusCode::BAD_REQUEST, e),
    }
}

fn social_friends_payload(state: &AppState, account_id: &str) -> serde_json::Value {
    if !friends::valid_account_id(account_id) {
        return json!({ "ok": false, "error": "Invalid account id." });
    }
    social_touch(state, account_id, "friends_poll");
    let Ok(hub) = state.social.read() else {
        return json!({ "ok": false, "error": "Social state unavailable" });
    };
    let acc = hub.accounts.get(account_id).cloned().unwrap_or_default();
    let self_profile = social_profile_with_presence(state, account_id, &hub.effective_status(account_id));
    let build = |ids: &[String]| -> Vec<serde_json::Value> {
        ids.iter()
            .map(|id| {
                let mut profile = social_profile_with_presence(state, id, &hub.effective_status(id));
                if let Some(obj) = profile.as_object_mut() {
                    obj.insert(
                        "favorite".to_string(),
                        json!(acc.favorites.iter().any(|f| f.eq_ignore_ascii_case(id))),
                    );
                    obj.insert("alias".to_string(), json!(hub.display_name(id)));
                }
                profile
            })
            .collect()
    };
    let friends = build(&acc.friends);
    let online_count = friends
        .iter()
        .filter(|f| f.get("online").and_then(|v| v.as_bool()).unwrap_or(false))
        .count();
    json!({
        "ok": true,
        "accountId": account_id,
        "self": self_profile,
        "friends": friends,
        "incoming": build(&acc.incoming),
        "outgoing": build(&acc.outgoing),
        "blocked": build(&acc.blocked),
        "recent": build(&acc.recent),
        "onlineFriends": online_count,
        "totalFriends": acc.friends.len(),
        "settings": { "acceptInvites": "public" },
    })
}

async fn friends_public_list(
    Path(account_id): Path<String>,
    State(state): State<Arc<AppState>>,
) -> impl IntoResponse {
    if !friends::valid_account_id(&account_id) {
        return (StatusCode::BAD_REQUEST, Json(json!([])));
    }
    social_touch(&state, &account_id, "friends_poll");
    let list = state
        .social
        .read()
        .map(|hub| hub.public_friends(&account_id))
        .unwrap_or_default();
    (StatusCode::OK, Json(json!(list)))
}

async fn friends_summary(
    Path(account_id): Path<String>,
    State(state): State<Arc<AppState>>,
) -> impl IntoResponse {
    if !friends::valid_account_id(&account_id) {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "Invalid account id." })),
        );
    }
    social_touch(&state, &account_id, "friends_poll");
    let summary = match state.social.read() {
        Ok(hub) => hub.summary(&account_id, &|id| {
            social_profile_with_presence(&state, id, &hub.effective_status(id))
        }),
        Err(_) => json!({
            "friends": [], "incoming": [], "outgoing": [], "suggested": [],
            "blocklist": [], "settings": { "acceptInvites": "public" }
        }),
    };
    (StatusCode::OK, Json(summary))
}

async fn friends_blocklist_public(
    Path(account_id): Path<String>,
    State(state): State<Arc<AppState>>,
) -> impl IntoResponse {
    if !friends::valid_account_id(&account_id) {
        return (StatusCode::BAD_REQUEST, Json(json!([])));
    }
    let blocked = state
        .social
        .read()
        .ok()
        .and_then(|hub| hub.accounts.get(&account_id).map(|acc| acc.blocked.clone()))
        .unwrap_or_default();
    (StatusCode::OK, Json(json!(blocked)))
}

async fn friends_recent_public(
    Path(account_id): Path<String>,
    State(state): State<Arc<AppState>>,
) -> impl IntoResponse {
    if !friends::valid_account_id(&account_id) {
        return (StatusCode::BAD_REQUEST, Json(json!([])));
    }
    let recent = state
        .social
        .read()
        .map(|hub| {
            let acc = hub.accounts.get(&account_id).cloned().unwrap_or_default();
            acc.recent
                .iter()
                .map(|id| {
                    let (status, _, _) = hub.effective_status(id);
                    json!({
                        "accountId": id,
                        "displayName": hub.display_name(id),
                        "status": status,
                        "online": status != "offline",
                    })
                })
                .collect::<Vec<_>>()
        })
        .unwrap_or_default();
    (StatusCode::OK, Json(json!(recent)))
}

async fn friends_settings() -> impl IntoResponse {
    Json(json!({ "acceptInvites": "public" }))
}

async fn friends_add(
    Path((account_id, friend_id)): Path<(String, String)>,
    State(state): State<Arc<AppState>>,
) -> impl IntoResponse {
    social_touch(&state, &account_id, "friends_add");
    let outcome = match state.social.write() {
        Ok(mut hub) => {
            let target = hub.resolve_account(&friend_id);
            let res = hub.send_request(&account_id, &target);
            if res.is_ok() {
                let _ = hub.save(&state.store);
            }
            res
        }
        Err(_) => Err("Social state unavailable".to_string()),
    };
    social_result(outcome)
}

async fn friends_accept(
    Path((account_id, friend_id)): Path<(String, String)>,
    State(state): State<Arc<AppState>>,
) -> impl IntoResponse {
    social_touch(&state, &account_id, "friends_accept");
    let outcome = match state.social.write() {
        Ok(mut hub) => {
            let target = hub.resolve_account(&friend_id);
            let res = hub.accept_request(&account_id, &target);
            if res.is_ok() {
                let _ = hub.save(&state.store);
            }
            res
        }
        Err(_) => Err("Social state unavailable".to_string()),
    };
    social_result(outcome)
}

async fn friends_remove(
    Path((account_id, friend_id)): Path<(String, String)>,
    State(state): State<Arc<AppState>>,
) -> impl IntoResponse {
    let outcome = match state.social.write() {
        Ok(mut hub) => {
            let target = hub.resolve_account(&friend_id);
            let res = hub.remove_friend(&account_id, &target);
            if res.is_ok() {
                let _ = hub.save(&state.store);
            }
            res
        }
        Err(_) => Err("Social state unavailable".to_string()),
    };
    social_result(outcome)
}

async fn friends_block(
    Path((account_id, friend_id)): Path<(String, String)>,
    State(state): State<Arc<AppState>>,
) -> impl IntoResponse {
    let outcome = match state.social.write() {
        Ok(mut hub) => {
            let target = hub.resolve_account(&friend_id);
            let res = hub.block_user(&account_id, &target);
            if res.is_ok() {
                let _ = hub.save(&state.store);
            }
            res
        }
        Err(_) => Err("Social state unavailable".to_string()),
    };
    social_result(outcome)
}

async fn friends_unblock(
    Path((account_id, friend_id)): Path<(String, String)>,
    State(state): State<Arc<AppState>>,
) -> impl IntoResponse {
    let outcome = match state.social.write() {
        Ok(mut hub) => {
            let target = hub.resolve_account(&friend_id);
            let res = hub.unblock_user(&account_id, &target);
            if res.is_ok() {
                let _ = hub.save(&state.store);
            }
            res
        }
        Err(_) => Err("Social state unavailable".to_string()),
    };
    social_result(outcome)
}

async fn social_friends_get(
    Query(query): Query<HashMap<String, String>>,
    State(state): State<Arc<AppState>>,
) -> impl IntoResponse {
    let account_id = query_account(&query);
    if !friends::valid_account_id(&account_id) {
        return api_error(StatusCode::BAD_REQUEST, "Invalid account id.");
    }
    (StatusCode::OK, Json(social_friends_payload(&state, &account_id)))
}

async fn social_profile_get(
    Path(account_id): Path<String>,
    State(state): State<Arc<AppState>>,
) -> impl IntoResponse {
    if !friends::valid_account_id(&account_id) {
        return api_error(StatusCode::BAD_REQUEST, "Invalid account id.");
    }
    let presence = state
        .social
        .read()
        .map(|hub| hub.effective_status(&account_id))
        .unwrap_or_else(|_| ("offline".to_string(), String::new(), String::new()));
    let profile = social_profile_with_presence(&state, &account_id, &presence);
    (StatusCode::OK, Json(json!({ "ok": true, "profile": profile })))
}

async fn social_presence_get(
    Query(query): Query<HashMap<String, String>>,
    State(state): State<Arc<AppState>>,
) -> impl IntoResponse {
    let account_id = query_account(&query);
    if !friends::valid_account_id(&account_id) {
        return api_error(StatusCode::BAD_REQUEST, "Invalid account id.");
    }
    let (status, playlist_id, match_id) = state
        .social
        .read()
        .map(|hub| hub.effective_status(&account_id))
        .unwrap_or_else(|_| ("offline".to_string(), String::new(), String::new()));
    (StatusCode::OK, Json(json!({
        "ok": true,
        "accountId": account_id,
        "status": status,
        "online": status != "offline",
        "playlistId": playlist_id,
        "matchId": match_id,
    })))
}

async fn social_action_post(
    Path(action): Path<String>,
    State(state): State<Arc<AppState>>,
    Json(body): Json<serde_json::Value>,
) -> impl IntoResponse {
    let account_id = body_account(&body);
    if !friends::valid_account_id(&account_id) {
        return api_error(StatusCode::BAD_REQUEST, "Invalid account id.");
    }
    let action = action.to_ascii_lowercase();
    if action == "presence" {
        let status = body.get("status").and_then(|v| v.as_str()).unwrap_or("online");
        let playlist_id = body.get("playlist_id").or_else(|| body.get("playlistId")).and_then(|v| v.as_str()).unwrap_or("");
        let match_id = body.get("match_id").or_else(|| body.get("matchId")).and_then(|v| v.as_str()).unwrap_or("");
        let outcome = match state.social.write() {
            Ok(mut hub) => {
                hub.note_name(&account_id, state.store.get_or_create_account(&account_id, &account_id).map(|v| v.display_name).unwrap_or_else(|_| account_id.clone()).as_str());
                hub.set_presence(&account_id, status, playlist_id, match_id, "presence_api");
                let (s, p, m) = hub.effective_status(&account_id);
                Ok(json!({ "ok": true, "accountId": account_id, "status": s, "playlistId": p, "matchId": m }))
            }
            Err(_) => Err("Social state unavailable".to_string()),
        };
        return social_result(outcome);
    }
    let friend_raw = body
        .get("friend_id")
        .or_else(|| body.get("friendId"))
        .or_else(|| body.get("friend"))
        .or_else(|| body.get("display_name"))
        .or_else(|| body.get("displayName"))
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .to_string();
    if friend_raw.is_empty() {
        return api_error(StatusCode::BAD_REQUEST, "friend_id or display_name is required.");
    }
    social_touch(&state, &account_id, "social_action");
    let outcome = match state.social.write() {
        Ok(mut hub) => {
            let target = hub.resolve_account(&friend_raw);
            let res = match action.as_str() {
                "request" | "add" => hub.send_request(&account_id, &target),
                "accept" => hub.accept_request(&account_id, &target),
                "decline" | "cancel" => hub.decline_request(&account_id, &target),
                "remove" | "unfriend" => hub.remove_friend(&account_id, &target),
                "block" => hub.block_user(&account_id, &target),
                "unblock" => hub.unblock_user(&account_id, &target),
                "favorite" => hub.toggle_favorite(&account_id, &target),
                _ => Err(format!("Unknown social action: {action}")),
            };
            if res.is_ok() {
                let _ = hub.save(&state.store);
            }
            res
        }
        Err(_) => Err("Social state unavailable".to_string()),
    };
    social_result(outcome)
}

async fn party_user_state(
    Path(account_id): Path<String>,
    State(state): State<Arc<AppState>>,
) -> impl IntoResponse {
    let current: Vec<serde_json::Value> = state
        .parties
        .read()
        .map(|map| {
            map.values()
                .filter(|p| {
                    p.get("members")
                        .and_then(|m| m.as_array())
                        .is_some_and(|arr| arr.iter().any(|mem| mem["account_id"].as_str() == Some(&account_id)))
                })
                .cloned()
                .collect()
        })
        .unwrap_or_default();
    Json(json!({
        "current": current,
        "pending": [],
        "invites": [],
        "pings": []
    }))
}

async fn party_create(
    State(state): State<Arc<AppState>>,
    Json(body): Json<serde_json::Value>,
) -> impl IntoResponse {
    let party_id = Uuid::new_v4().to_string();
    let join_info = body.get("join_info").cloned().unwrap_or_else(|| json!({}));
    let account_id = join_info
        .get("connection")
        .and_then(|c| c.get("id"))
        .and_then(|v| v.as_str())
        .and_then(|s| s.split('@').next())
        .unwrap_or(state.store.primary_account_id())
        .to_string();
    let now = Utc::now();
    let party = json!({
        "id": party_id,
        "created_at": now,
        "updated_at": now,
        "config": body.get("config").cloned().unwrap_or_else(|| json!({})),
        "meta": body.get("meta").cloned().unwrap_or_else(|| json!({})),
        "members": [{
            "account_id": account_id,
            "meta": {},
            "connections": [join_info.get("connection").cloned().unwrap_or_else(|| json!({}))],
            "revision": 0,
            "updated_at": now,
            "joined_at": now,
            "role": "CAPTAIN"
        }],
        "applicants": [],
        "invites": [],
        "revision": 0
    });
    if let Ok(mut map) = state.parties.write() {
        map.insert(party_id.clone(), party.clone());
    }
    if let Ok(mut hub) = state.social.write() {
        hub.set_presence(&account_id, "in_lobby", "", "", "party_create");
    }
    (StatusCode::OK, Json(party))
}

async fn party_get(
    Path(party_id): Path<String>,
    State(state): State<Arc<AppState>>,
) -> impl IntoResponse {
    let found = state.parties.read().ok().and_then(|m| m.get(&party_id).cloned());
    match found {
        Some(party) => (StatusCode::OK, Json(party)),
        None => api_error(StatusCode::NOT_FOUND, "Party not found"),
    }
}

async fn party_delete(
    Path(party_id): Path<String>,
    State(state): State<Arc<AppState>>,
) -> impl IntoResponse {
    if let Ok(mut map) = state.parties.write() {
        map.remove(&party_id);
    }
    StatusCode::NO_CONTENT
}

async fn party_member_join(
    Path((party_id, account_id)): Path<(String, String)>,
    State(state): State<Arc<AppState>>,
    body: Option<Json<serde_json::Value>>,
) -> impl IntoResponse {
    let payload = body.map(|b| b.0).unwrap_or_else(|| json!({}));
    let now = Utc::now();
    let mut recipients = Vec::new();
    let updated = state.parties.write().ok().and_then(|mut map| {
        let party = map.get_mut(&party_id)?;
        let members = party.get_mut("members")?.as_array_mut()?;
        if !members.iter().any(|m| m["account_id"].as_str() == Some(&account_id)) {
            members.push(json!({
                "account_id": account_id,
                "meta": payload.get("meta").cloned().unwrap_or_else(|| json!({})),
                "connections": [payload.get("connection").cloned().unwrap_or_else(|| json!({}))],
                "revision": 0,
                "updated_at": now,
                "joined_at": now,
                "role": "MEMBER"
            }));
        }
        for m in members.iter() {
            if let Some(id) = m["account_id"].as_str() {
                recipients.push(id.to_string());
            }
        }
        let rev = party.get("revision").and_then(|v| v.as_u64()).unwrap_or(0) + 1;
        party["revision"] = json!(rev);
        party["updated_at"] = json!(now);
        Some(party.clone())
    });
    match updated {
        Some(party) => {
            let members_now: Vec<String> = party
                .get("members")
                .and_then(|m| m.as_array())
                .map(|arr| {
                    arr.iter()
                        .filter_map(|m| m["account_id"].as_str().map(str::to_string))
                        .collect()
                })
                .unwrap_or_default();
            if let Ok(mut hub) = state.social.write() {
                for member in &members_now {
                    if member != &account_id {
                        hub.record_recent(member, &account_id);
                        hub.record_recent(&account_id, member);
                    }
                }
                hub.set_presence(&account_id, "in_lobby", "", "", "party_join");
                let _ = hub.save(&state.store);
            }
            for r in recipients {
                let _ = state.xmpp_tx.send(xmpp::build_party_event_stanza(
                    &r,
                    &party_id,
                    "com.epicgames.social.party.notification.v0.MEMBER_JOINED",
                    &account_id,
                ));
            }
            (StatusCode::OK, Json(party))
        }
        None => api_error(StatusCode::NOT_FOUND, "Party not found"),
    }
}

async fn party_invite(
    Path((party_id, target_id)): Path<(String, String)>,
    State(state): State<Arc<AppState>>,
) -> impl IntoResponse {
    let exists = state.parties.read().ok().is_some_and(|m| m.contains_key(&party_id));
    if !exists {
        return api_error(StatusCode::NOT_FOUND, "Party not found");
    }
    let _ = state.xmpp_tx.send(xmpp::build_party_event_stanza(
        &target_id,
        &party_id,
        "com.epicgames.social.party.notification.v0.INITIAL_INVITE",
        &target_id,
    ));
    (StatusCode::OK, Json(json!({ "invited": target_id, "party_id": party_id })))
}

async fn party_patch(
    Path(party_id): Path<String>,
    State(state): State<Arc<AppState>>,
    Json(patch): Json<serde_json::Value>,
) -> impl IntoResponse {
    let updated = state.parties.write().ok().and_then(|mut map| {
        let party = map.get_mut(&party_id)?;
        if let Some(cfg) = patch.get("config") {
            party["config"] = cfg.clone();
        }
        if let Some(meta) = patch.get("meta").and_then(|v| v.get("update")) {
            party["meta"] = meta.clone();
        }
        let rev = party.get("revision").and_then(|v| v.as_u64()).unwrap_or(0) + 1;
        party["revision"] = json!(rev);
        party["updated_at"] = json!(Utc::now());
        Some(party.clone())
    });
    match updated {
        Some(party) => (StatusCode::OK, Json(party)),
        None => api_error(StatusCode::NOT_FOUND, "Party not found"),
    }
}

async fn list_era_capabilities(State(state): State<Arc<AppState>>) -> impl IntoResponse {
    let active = state
        .active_build_version
        .read()
        .map(|g| g.clone())
        .unwrap_or_else(|_| state.config.project.build_version.clone());
    Json(json!({
        "activeVersion": active,
        "filterMode": state.config.era.filter_mode.as_str(),
        "availableFilterModes": [
            CatalogFilterMode::CleanAll.as_str(),
            CatalogFilterMode::EverythingRaw.as_str(),
            CatalogFilterMode::Progression.as_str()
        ],
        "capabilities": resolve_era_capability(&active),
        "presetCount": supported_season_presets().len()
    }))
}

async fn voice_room_token(
    Path((deployment_id, room_name)): Path<(String, String)>,
    State(state): State<Arc<AppState>>,
    Json(body): Json<serde_json::Value>,
) -> impl IntoResponse {
    let account_id = body
        .get("participants")
        .and_then(|v| v.as_array())
        .and_then(|a| a.first())
        .and_then(|p| p.get("puid"))
        .and_then(|v| v.as_str())
        .unwrap_or(state.store.primary_account_id());
    let host = effective_advertised_host(&state);
    let token = format!("projectr_rtc_{}", Uuid::new_v4().simple());
    Json(json!({
        "roomName": room_name,
        "deploymentId": deployment_id,
        "clientBaseUrl": format!("ws://{host}:{}/voice/{room_name}", state.config.network.xmpp_ws_port),
        "participants": [{
            "puid": account_id,
            "token": token,
            "hardMuted": false
        }]
    }))
}

async fn voice_token_simple(
    State(state): State<Arc<AppState>>,
    Json(body): Json<serde_json::Value>,
) -> impl IntoResponse {
    let match_id = body.get("match_id").and_then(|v| v.as_str()).unwrap_or("lobby");
    let account_id = body.get("account_id").and_then(|v| v.as_str()).unwrap_or(state.store.primary_account_id());
    let host = effective_advertised_host(&state);
    Json(json!({
        "ok": true,
        "roomName": format!("projectr_voice_{match_id}"),
        "accountId": account_id,
        "clientBaseUrl": format!("ws://{host}:{}/voice/{match_id}", state.config.network.xmpp_ws_port),
        "token": format!("projectr_rtc_{}", Uuid::new_v4().simple()),
        "note": "Local XMPP signaling token issued; external Vivox/EOS cloud voice requires proprietary Epic credentials."
    }))
}

async fn gameplay_progress(
    State(state): State<Arc<AppState>>,
    Json(body): Json<serde_json::Value>,
) -> impl IntoResponse {
    let account_id = body.get("account_id").and_then(|v| v.as_str()).unwrap_or(state.store.primary_account_id());
    let gold_delta = body.get("gold_bars_delta").and_then(|v| v.as_i64()).unwrap_or(0);
    let quest_id = body.get("quest_id").and_then(|v| v.as_str()).unwrap_or("");
    let increment = body.get("increment").and_then(|v| v.as_u64()).unwrap_or(0) as u32;
    let pass_xp = body.get("pass_xp").and_then(|v| v.as_u64()).unwrap_or(0);
    let playlist_id = body
        .get("playlist_id")
        .and_then(|v| v.as_str())
        .unwrap_or("Playlist_DefaultSolo")
        .to_string();
    let sprite_id = body.get("sprite_id").and_then(|v| v.as_str()).map(str::to_string);
    let sprite_variant = body.get("variant").and_then(|v| v.as_str()).map(str::to_string);
    let mut pass_summary: Option<serde_json::Value> = None;
    let mut sprite_summary: Option<serde_json::Value> = None;
    if is_public_online_mode(&state) {
        if let Ok(existing) = state.store.get_or_create_account(account_id, state.store.primary_display_name()) {
            if let Err(msg) = security::isolation::ensure_online_progression_allowed(&existing) {
                return api_error(StatusCode::FORBIDDEN, msg);
            }
        }
    }
    let updated = state.store.mutate_account(account_id, |vault| {
        if is_public_online_mode(&state) {
            security::isolation::ensure_online_progression_allowed(vault)?;
        }
        lobby::ensure_lobby_state(vault);
        if let Some(athena) = vault.profiles.get_mut("athena") {
            if let Some(attrs) = athena.stats.get_mut("attributes").and_then(|v| v.as_object_mut()) {
                let current_gold = attrs.get("gold_bars").and_then(|v| v.as_i64()).unwrap_or(0);
                let next_gold = (current_gold + gold_delta).clamp(0, 5000);
                attrs.insert("gold_bars".to_string(), json!(next_gold));
            }
            athena.rvn += 1;
            athena.command_revision += 1;
        }
        if !quest_id.is_empty() && increment > 0 {
            for q in &mut vault.quests {
                if q.quest_id == quest_id && !q.completed {
                    q.current = (q.current + increment).min(q.target);
                    if q.current >= q.target {
                        q.completed = true;
                        if !q.claimed {
                            q.claimed = true;
                            vault.vbucks = (vault.vbucks + q.vbucks_reward).clamp(0, 250_000);
                        }
                    }
                }
            }
        }
        if pass_xp > 0 {
            pass_summary = Some(lobby::apply_match_xp(vault, &playlist_id, pass_xp));
        }
        if let Some(sid) = &sprite_id {
            sprite_summary = Some(match lobby::discover_sprite(vault, sid, sprite_variant.as_deref()) {
                Ok(v) => v,
                Err(e) => json!({ "error": e }),
            });
        }
        Ok(())
    });
    match updated {
        Ok(vault) => {
            let gold = vault
                .profiles
                .get("athena")
                .and_then(|p| p.stats.get("attributes"))
                .and_then(|a| a.get("gold_bars"))
                .and_then(|v| v.as_i64())
                .unwrap_or(0);
            let _ = state.xmpp_tx.send(xmpp::build_profile_refresh_stanza(
                account_id,
                "GameplayProgress",
            ));
            let mut payload = json!({
                "ok": true,
                "goldBars": gold,
                "vbucks": vault.vbucks,
                "passes": lobby::passes_payload(&vault).get("passes").cloned().unwrap_or(json!([])),
                "spritedeck": lobby::spritedeck_payload(&vault),
                "quests": lobby::quests_payload(&vault).get("quests").cloned().unwrap_or(json!([])),
            });
            if let Some(map) = payload.as_object_mut() {
                if let Some(p) = &pass_summary {
                    map.insert("passXp".to_string(), p.clone());
                }
                if let Some(s) = &sprite_summary {
                    map.insert("sprite".to_string(), s.clone());
                }
            }
            (StatusCode::OK, Json(payload))
        }
        Err(e) => api_error(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

async fn stw_outpost_save(
    State(state): State<Arc<AppState>>,
    Json(body): Json<serde_json::Value>,
) -> impl IntoResponse {
    let account_id = body.get("account_id").and_then(|v| v.as_str()).unwrap_or(state.store.primary_account_id());
    let theater_id = body.get("theater_id").and_then(|v| v.as_str()).unwrap_or("outpost0");
    let structure_count = body.get("structure_count").and_then(|v| v.as_u64()).unwrap_or(0);
    let trap_count = body.get("trap_count").and_then(|v| v.as_u64()).unwrap_or(0);
    let avg_durability = body.get("avg_trap_durability").and_then(|v| v.as_f64()).unwrap_or(1.0);
    let serialized = body.get("serialized_state").and_then(|v| v.as_str()).unwrap_or("{}");
    let updated = state.store.mutate_account(account_id, |vault| {
        if let Some(outpost) = vault.profiles.get_mut("outpost") {
            if let Some(attrs) = outpost.stats.get_mut("attributes").and_then(|v| v.as_object_mut()) {
                attrs.insert("theater_id".to_string(), json!(theater_id));
                attrs.insert("structure_count".to_string(), json!(structure_count));
                attrs.insert("trap_count".to_string(), json!(trap_count));
                attrs.insert("avg_trap_durability".to_string(), json!(avg_durability));
                attrs.insert("serialized_state".to_string(), json!(serialized));
                attrs.insert("last_saved_at".to_string(), json!(Utc::now()));
            }
            outpost.rvn += 1;
            outpost.command_revision += 1;
        }
        Ok(())
    });
    match updated {
        Ok(_) => (StatusCode::OK, Json(json!({ "ok": true, "accountId": account_id, "theaterId": theater_id }))),
        Err(e) => api_error(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

async fn stw_outpost_get(
    Path(account_id): Path<String>,
    State(state): State<Arc<AppState>>,
) -> impl IntoResponse {
    match state.store.get_or_create_account(&account_id, &account_id) {
        Ok(vault) => {
            let outpost = vault.profiles.get("outpost");
            (StatusCode::OK, Json(json!({ "accountId": account_id, "outpost": outpost })))
        }
        Err(e) => api_error(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

async fn server_pool_list(State(state): State<Arc<AppState>>) -> impl IntoResponse {
    let entries: Vec<ServerPoolEntry> = state
        .server_pool
        .read()
        .map(|m| m.values().cloned().collect())
        .unwrap_or_default();
    Json(json!({ "activeServers": entries.len(), "servers": entries }))
}

async fn server_pool_allocate(
    headers: HeaderMap,
    State(state): State<Arc<AppState>>,
    Json(body): Json<serde_json::Value>,
) -> impl IntoResponse {
    if let Err(err) = verify_admin_header(&headers) {
        return err;
    }
    let playlist_id = body
        .get("playlist_id")
        .and_then(|v| v.as_str())
        .unwrap_or("Playlist_DefaultSolo")
        .to_string();
    let account_id = body
        .get("account_id")
        .and_then(|v| v.as_str())
        .unwrap_or(state.store.primary_account_id())
        .to_string();
    let match_id = Uuid::new_v4().to_string();
    let base_port = state.config.network.gameserver_udp_port;
    let allocated_port = {
        let Ok(map) = state.server_pool.read() else {
            return api_error(StatusCode::INTERNAL_SERVER_ERROR, "Server pool unavailable");
        };
        let used: std::collections::HashSet<u16> = map.values().map(|e| e.udp_port).collect();
        (1..=64u16)
            .map(|offset| base_port.saturating_add(offset))
            .find(|p| !used.contains(p))
    };
    let Some(udp_port) = allocated_port else {
        return api_error(StatusCode::SERVICE_UNAVAILABLE, "No free dedicated server UDP ports remaining");
    };
    let entry = ServerPoolEntry {
        match_id: match_id.clone(),
        playlist_id,
        udp_port,
        account_id,
        status: "allocated_port".to_string(),
        pid: None,
        created_at: Utc::now().to_rfc3339(),
    };
    if let Ok(mut map) = state.server_pool.write() {
        map.insert(match_id.clone(), entry.clone());
    }
    (StatusCode::OK, Json(json!({ "ok": true, "server": entry })))
}

async fn server_pool_reclaim(
    headers: HeaderMap,
    Path(match_id): Path<String>,
    State(state): State<Arc<AppState>>,
) -> impl IntoResponse {
    if let Err(err) = verify_admin_header(&headers) {
        return err;
    }
    let removed = state
        .server_pool
        .write()
        .ok()
        .and_then(|mut m| m.remove(&match_id));
    match removed {
        Some(entry) => (StatusCode::OK, Json(json!({ "ok": true, "reclaimed": entry }))),
        None => api_error(StatusCode::NOT_FOUND, "Match ID not found in server pool"),
    }
}

async fn admin_shop_lockout(
    headers: HeaderMap,
    State(state): State<Arc<AppState>>,
    Json(body): Json<serde_json::Value>,
) -> impl IntoResponse {
    if let Err(err) = verify_admin_header(&headers) {
        return err;
    }
    let minutes = body.get("minutes").and_then(|v| v.as_i64()).unwrap_or(0).clamp(0, 1440);
    let vault = match state.store.get_or_create_account(state.store.primary_account_id(), state.store.primary_display_name()) {
        Ok(v) => v,
        Err(e) => return api_error(StatusCode::INTERNAL_SERVER_ERROR, e),
    };
    let mut catalog = match get_or_refresh_shop(&state, &vault).await {
        Ok(c) => c,
        Err(e) => return api_error(StatusCode::INTERNAL_SERVER_ERROR, e),
    };
    catalog.lockout_until = if minutes > 0 {
        Some(Utc::now() + chrono::Duration::minutes(minutes))
    } else {
        None
    };
    if let Err(e) = state.store.save_shop_catalog(&catalog) {
        return api_error(StatusCode::INTERNAL_SERVER_ERROR, e);
    }
    (StatusCode::OK, Json(json!({ "ok": true, "lockoutUntil": catalog.lockout_until })))
}

async fn matchmaking_find_player() -> impl IntoResponse {
    Json(json!([]))
}

async fn matchmaking_ticket(
    Path(account_id): Path<String>,
    Query(query): Query<HashMap<String, String>>,
    State(state): State<Arc<AppState>>,
) -> impl IntoResponse {
    // The ticket query carries the mode/playlist picked in the lobby when present.
    for key in ["playlistId", "playlistName", "playlist", "bucketId", "bucket_id", "linkCode"] {
        if let Some(raw) = query.get(key) {
            if let Some(playlist) = playlist_modes::token_from_bucket(raw) {
                let _ = state.store.mutate_account(&account_id, |vault| {
                    vault.selected_playlist = playlist.clone();
                    Ok(())
                });
                break;
            }
        }
    }
    let playlist_for_presence = state
        .store
        .get_account(&account_id)
        .map(|v| v.selected_playlist)
        .filter(|p| !p.trim().is_empty())
        .unwrap_or_else(|| playlist_modes::DEFAULT_PLAYLIST.to_string());
    if let Ok(mut hub) = state.social.write() {
        let name = state
            .store
            .get_account(&account_id)
            .map(|v| v.display_name)
            .unwrap_or_else(|| account_id.clone());
        hub.note_name(&account_id, &name);
        hub.set_presence(&account_id, "in_lobby", &playlist_for_presence, "", "matchmaking_ticket");
    }
    let host = effective_advertised_host(&state);
    Json(json!({
        "serviceUrl": format!("ws://{}:{}", host, state.config.network.xmpp_ws_port),
        "ticketType": "mms-player",
        "payload": account_id,
        "signature": Uuid::new_v4().to_string()
    }))
}

fn build_matchmaking_session(state: &AppState, session_id: &str, playlist_id: &str) -> serde_json::Value {
    let host = effective_advertised_host(state);
    let build_unique_id = state.config.project.build_version.replace('.', "");
    let game_mode = playlist_modes::game_mode_for_playlist(playlist_id);
    let infinite = state
        .store
        .get_account(state.store.primary_account_id())
        .map(|vault| vault.infinite_royale)
        .unwrap_or_default();
    json!({
        "id": session_id,
        "ownerId": state.store.primary_account_id(),
        "ownerName": "Fortnite",
        "serverName": "Fortnite",
        "serverAddress": host,
        "serverPort": state.config.network.gameserver_udp_port,
        "maxPublicPlayers": 100,
        "openPublicPlayers": 99,
        "maxPrivatePlayers": 0,
        "openPrivatePlayers": 0,
        "shouldAdvertise": false,
        "allowJoinInProgress": true,
        "allowInvites": true,
        "usesPresence": false,
        "allowJoinViaPresence": true,
        "allowJoinViaPresenceFriendsOnly": false,
        "buildUniqueId": build_unique_id,
        "attributes": {
            "REGION_s": "NAE",
            "GAMEMODE_s": game_mode,
            "ALLOWBROADCASTING_b": false,
            "SUBREGION_s": "NAE",
            "DCID_s": "NAE",
            "PLAYLISTNAME_s": playlist_id,
            "PLAYLIST_s": playlist_id,
            "MATCHMAKINGPOOL_s": "Any",
            "TENANT_s": "Fortnite",
            "tenant_s": "Fortnite",
            "buildUniqueId_s": build_unique_id,
            "SESSIONKEY_s": session_id,
            "INFINITE_b": infinite.is_infinite,
            "INFINITELEVEL_i": infinite.infinite_level
        },
        "serverKey": Uuid::new_v4().simple().to_string(),
        "publicPlayers": [],
        "privatePlayers": [],
        "totalPlayers": 1,
        "started": false
    })
}

async fn matchmaking_session_info(
    Path(session_id): Path<String>,
    State(state): State<Arc<AppState>>,
) -> impl IntoResponse {
    let playlist = current_selected_playlist(&state);
    Json(build_matchmaking_session(&state, &session_id, &playlist))
}

async fn matchmaking_request(
    State(state): State<Arc<AppState>>,
    body: Option<Json<serde_json::Value>>,
) -> impl IntoResponse {
    if let Some(Json(payload)) = body {
        if let Some(playlist) = playlist_modes::playlist_from_json(&payload) {
            let _ = persist_selected_playlist(&state, state.store.primary_account_id(), &playlist);
        }
    }
    let playlist = current_selected_playlist(&state);
    let session_id = Uuid::new_v4().simple().to_string().to_uppercase();
    Json(json!([build_matchmaking_session(&state, &session_id, &playlist)]))
}

fn current_selected_playlist(state: &AppState) -> String {
    state
        .store
        .get_or_create_account(state.store.primary_account_id(), state.store.primary_display_name())
        .map(|vault| {
            if vault.selected_playlist.trim().is_empty() {
                playlist_modes::DEFAULT_PLAYLIST.to_string()
            } else {
                vault.selected_playlist
            }
        })
        .unwrap_or_else(|_| playlist_modes::DEFAULT_PLAYLIST.to_string())
}

fn persist_selected_playlist(state: &AppState, account_id: &str, playlist: &str) -> Result<String, String> {
    let resolved = playlist_modes::resolve_playlist(playlist)
        .ok_or_else(|| format!("Unsupported playlist: {playlist}"))?;
    let updated = state.store.mutate_account(account_id, |vault| {
        vault.selected_playlist = resolved.clone();
        Ok(())
    })?;
    Ok(updated.selected_playlist)
}

fn apply_launch_link(state: &AppState, code: &str) -> serde_json::Value {
    let playlist = match playlist_modes::resolve_playlist(code) {
        Some(resolved) => persist_selected_playlist(state, state.store.primary_account_id(), &resolved)
            .unwrap_or_else(|_| current_selected_playlist(state)),
        None => current_selected_playlist(state),
    };
    json!({
        "status": "notified",
        "linkCode": code,
        "playlistId": playlist,
        "playlistName": playlist
    })
}

async fn content_launch_link(
    Path(code): Path<String>,
    State(state): State<Arc<AppState>>,
) -> impl IntoResponse {
    Json(apply_launch_link(&state, &code))
}

async fn content_launch_link_body(
    State(state): State<Arc<AppState>>,
    Json(body): Json<serde_json::Value>,
) -> impl IntoResponse {
    let code = ["linkCode", "link_code", "code", "playlistId", "playlistName", "playlist"]
        .iter()
        .find_map(|key| body.get(*key).and_then(|v| v.as_str()))
        .unwrap_or("")
        .to_string();
    Json(apply_launch_link(&state, &code))
}

async fn content_launch_data(State(state): State<Arc<AppState>>) -> impl IntoResponse {
    let playlist = current_selected_playlist(&state);
    Json(json!({
        "status": "notified",
        "playlistId": playlist,
        "playlistName": playlist,
        "selectedPlaylist": playlist
    }))
}

async fn session_playlist_get(
    Query(query): Query<HashMap<String, String>>,
    State(state): State<Arc<AppState>>,
) -> impl IntoResponse {
    let account_id = query
        .get("account_id")
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .unwrap_or(state.store.primary_account_id())
        .to_string();
    match state.store.get_or_create_account(&account_id, state.store.primary_display_name()) {
        Ok(vault) => {
            let playlist = if vault.selected_playlist.trim().is_empty() {
                playlist_modes::DEFAULT_PLAYLIST.to_string()
            } else {
                vault.selected_playlist.clone()
            };
            (
                StatusCode::OK,
                Json(json!({
                    "accountId": account_id,
                    "playlistId": playlist,
                    "gameMode": playlist_modes::game_mode_for_playlist(&playlist),
                    "infinite": infinite_state_json(&account_id, &vault.infinite_royale)
                })),
            )
        }
        Err(e) => api_error(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

async fn session_playlist_set(
    State(state): State<Arc<AppState>>,
    Json(body): Json<serde_json::Value>,
) -> impl IntoResponse {
    let account_id = body
        .get("accountId")
        .or_else(|| body.get("account_id"))
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(state.store.primary_account_id())
        .to_string();
    let Some(playlist) = playlist_modes::playlist_from_json(&body) else {
        return api_error(StatusCode::BAD_REQUEST, "Unsupported playlist");
    };
    match persist_selected_playlist(&state, &account_id, &playlist) {
        Ok(saved) => {
            if let Ok(mut hub) = state.social.write() {
                hub.set_presence(&account_id, "in_lobby", &saved, "", "playlist_select");
            }
            (
                StatusCode::OK,
                Json(json!({
                    "accountId": account_id,
                    "playlistId": saved,
                    "gameMode": playlist_modes::game_mode_for_playlist(&saved)
                })),
            )
        }
        Err(e) => api_error(StatusCode::BAD_REQUEST, e),
    }
}

async fn matchmaking_session_join(
    Path(session_id): Path<String>,
    Query(query): Query<HashMap<String, String>>,
    State(state): State<Arc<AppState>>,
) -> impl IntoResponse {
    let account_id = query
        .get("account_id")
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .unwrap_or(state.store.primary_account_id())
        .to_string();
    let playlist = current_selected_playlist(&state);
    if let Ok(mut hub) = state.social.write() {
        hub.set_presence(&account_id, "in_match", &playlist, &session_id, "session_join");
    }
    Json(json!({ "joined": true, "sessionId": session_id }))
}

async fn storefront_keychain() -> impl IntoResponse {
    Json(json!([]))
}

async fn privacy_account(Path(account_id): Path<String>) -> impl IntoResponse {
    Json(json!({
        "accountId": account_id,
        "optOutOfPublicLeaderboards": false
    }))
}

async fn socialban_account() -> impl IntoResponse {
    Json(json!({
        "bans": [],
        "warnings": []
    }))
}

async fn account_receipts() -> impl IntoResponse {
    Json(json!([]))
}

async fn creative_island_get(
    Path((account_id, slot_id)): Path<(String, u8)>,
    headers: HeaderMap,
    State(state): State<Arc<AppState>>,
) -> impl IntoResponse {
    let active_ver = extract_client_version(&headers, &state);
    match state
        .store
        .get_or_init_creative_island(&account_id, slot_id, &active_ver)
    {
        Ok(slot) => {
            let decoded_actors = slot.decode_actors_payload().unwrap_or_default();
            (
                StatusCode::OK,
                Json(json!({
                    "account_id": account_id,
                    "slot": slot,
                    "actors_decoded": decoded_actors
                })),
            )
        }
        Err(e) => api_error(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

async fn creative_island_put(
    Path((account_id, slot_id)): Path<(String, u8)>,
    headers: HeaderMap,
    State(state): State<Arc<AppState>>,
    Json(raw): Json<serde_json::Value>,
) -> impl IntoResponse {
    let active_ver = extract_client_version(&headers, &state);
    let mut slot = match state
        .store
        .get_or_init_creative_island(&account_id, slot_id, &active_ver)
    {
        Ok(s) => s,
        Err(e) => return api_error(StatusCode::INTERNAL_SERVER_ERROR, e),
    };

    if let Some(title) = raw.get("title").and_then(|v| v.as_str()) {
        slot.title = title.to_string();
    }
    if let Some(desc) = raw.get("description").and_then(|v| v.as_str()) {
        slot.description = desc.to_string();
    }
    if let Some(tpl) = raw.get("template_id").and_then(|v| v.as_str()) {
        slot.template_id = tpl.to_string();
    }
    if let Some(published) = raw.get("published").and_then(|v| v.as_bool()) {
        slot.published = published;
    }
    if let Some(settings) = raw.get("settings_json") {
        slot.settings_json = settings.clone();
    }
    if let Some(actors_val) = raw.get("actors_decoded") {
        if let Ok(payload) = serde_json::from_value::<CreativeIslandActorsPayload>(actors_val.clone()) {
            if let Err(e) = slot.encode_actors_payload(&payload) {
                return api_error(StatusCode::BAD_REQUEST, e);
            }
        }
    } else if let Some(blob_val) = raw.get("actors_blob") {
        if let Ok(bytes) = serde_json::from_value::<Vec<u8>>(blob_val.clone()) {
            slot.actors_blob = bytes;
        }
    }
    slot.updated_at = Utc::now();

    if let Err(e) = state.store.save_creative_island(&account_id, &slot) {
        return api_error(StatusCode::INTERNAL_SERVER_ERROR, e);
    }

    (
        StatusCode::OK,
        Json(json!({
            "saved": true,
            "account_id": account_id,
            "slot": slot
        })),
    )
}

async fn creative_islands_list(
    Path(account_id): Path<String>,
    State(state): State<Arc<AppState>>,
) -> impl IntoResponse {
    match state.store.list_creative_islands(&account_id) {
        Ok(slots) => (
            StatusCode::OK,
            Json(json!({
                "account_id": account_id,
                "islands": slots
            })),
        ),
        Err(e) => api_error(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

async fn creative_mnemonic_get(
    Path(mnemonic): Path<String>,
    State(state): State<Arc<AppState>>,
) -> impl IntoResponse {
    match state.store.resolve_mnemonic(&mnemonic) {
        Ok(Some((owner, slot))) => {
            let actors = slot.decode_actors_payload().unwrap_or_default();
            (
                StatusCode::OK,
                Json(json!({
                    "namespace": "fn",
                    "mnemonic": slot.island_code,
                    "accountId": owner,
                    "creatorName": owner,
                    "linkType": "Creative:Island",
                    "active": !slot.deleted,
                    "published": slot.published,
                    "version": 1,
                    "metadata": {
                        "title": slot.title,
                        "tagline": slot.description,
                        "islandType": slot.template_id,
                        "min_build": slot.min_build,
                        "max_build": slot.max_build,
                        "settings": slot.settings_json,
                        "actors": actors
                    }
                })),
            )
        }
        Ok(None) => api_error(
            StatusCode::NOT_FOUND,
            format!("Creative mnemonic '{mnemonic}' not found in this vault"),
        ),
        Err(e) => api_error(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

async fn creative_links_favorites(
    Path(account_id): Path<String>,
    State(state): State<Arc<AppState>>,
) -> impl IntoResponse {
    let islands = state.store.list_creative_islands(&account_id).unwrap_or_default();
    let vault = state.store.get_or_create_account(&account_id, state.store.primary_display_name()).ok();
    let favorites: Vec<String> = vault
        .as_ref()
        .map(|v| v.lobby.favorites.clone())
        .unwrap_or_default();
    let mut results: Vec<serde_json::Value> = Vec::new();
    for s in islands.into_iter().filter(|s| !s.deleted) {
        let is_favorite = favorites
            .iter()
            .any(|f| f.eq_ignore_ascii_case(&s.island_code));
        results.push(json!({
            "linkCode": s.island_code,
            "isFavorite": is_favorite,
            "sortDate": s.updated_at
        }));
    }
    for fav in &favorites {
        if !results
            .iter()
            .any(|r| r["linkCode"].as_str().is_some_and(|c| c.eq_ignore_ascii_case(fav)))
        {
            results.push(json!({
                "linkCode": fav,
                "isFavorite": true,
                "sortDate": Utc::now()
            }));
        }
    }
    Json(json!({ "results": results, "hasMore": false, "favorites": favorites }))
}

async fn discovery_surface_impl(
    state: Arc<AppState>,
    account_id: String,
    headers: HeaderMap,
) -> (StatusCode, Json<serde_json::Value>) {
    let active_ver = extract_client_version(&headers, &state);
    let era = resolve_era_capability(&active_ver);
    let islands = state.store.list_creative_islands(&account_id).unwrap_or_default();
    let vault = match state.store.get_or_create_account(&account_id, state.store.primary_display_name()) {
        Ok(v) => v,
        Err(e) => return api_error(StatusCode::INTERNAL_SERVER_ERROR, e),
    };
    let is_legacy_era = era.ue_generation == project_r_shared::UeGeneration::Ue4Legacy;
    let flat: Vec<serde_json::Value> = islands
        .iter()
        .filter(|s| !s.deleted && s.published)
        .map(|s| {
            json!({
                "mnemonic": s.island_code,
                "title": s.title,
                "description": s.description,
                "creatorName": account_id,
                "minBuild": s.min_build,
                "maxBuild": s.max_build,
                "playlist": if is_legacy_era { "Playlist_Playground" } else { "Playlist_Creative_PlayOnly" },
                "arena1v1": lobby::is_arena_island(s),
                "arena": if lobby::is_arena_island(s) { Some(lobby::arena_settings_for_island(s)) } else { None },
                "updatedAt": s.updated_at
            })
        })
        .collect();
    let mut payload = lobby::discovery_rows(&era.era_id, &islands, &vault);
    if let Some(map) = payload.as_object_mut() {
        map.insert("islands".to_string(), json!(flat));
        map.insert("era".to_string(), json!(era.era_id));
        map.insert("clientVersion".to_string(), json!(active_ver));
        map.insert("favorites".to_string(), json!(vault.lobby.favorites));
    }
    (StatusCode::OK, Json(payload))
}

async fn discovery_surface(
    Path(account_id): Path<String>,
    headers: HeaderMap,
    State(state): State<Arc<AppState>>,
) -> impl IntoResponse {
    discovery_surface_impl(state, account_id, headers).await
}

async fn discovery_surface_v2(
    headers: HeaderMap,
    Query(query): Query<HashMap<String, String>>,
    State(state): State<Arc<AppState>>,
) -> impl IntoResponse {
    let account_id = query_account(&query);
    discovery_surface_impl(state, account_id, headers).await
}

async fn island_save_mnemonic(
    Path(mnemonic): Path<String>,
    headers: HeaderMap,
    State(state): State<Arc<AppState>>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let active_ver = extract_client_version(&headers, &state);
    let resolved = match state.store.resolve_mnemonic(&mnemonic) {
        Ok(Some((owner, slot))) => (owner, slot),
        Ok(None) => {
            let primary = state.store.primary_account_id().to_string();
            (primary.clone(), project_r_shared::CreativeIslandSlot::default_for_slot(&primary, 1, &active_ver))
        }
        Err(e) => return api_error(StatusCode::INTERNAL_SERVER_ERROR, e),
    };

    let (owner, mut slot) = resolved;
    if let Some(title) = payload.get("title").and_then(|v| v.as_str()) {
        slot.title = title.to_string();
    }
    if let Some(desc) = payload.get("tagline").or_else(|| payload.get("description")).and_then(|v| v.as_str()) {
        slot.description = desc.to_string();
    }
    if let Some(actors_blob) = payload.get("actors_blob").and_then(|v| v.as_array()) {
        if let Ok(bytes) = serde_json::from_value::<Vec<u8>>(serde_json::Value::Array(actors_blob.clone())) {
            slot.actors_blob = bytes;
        }
    } else if let Some(actors_arr) = payload.get("actors").and_then(|v| v.as_array()) {
        if let Ok(serialized_actors) = serde_json::from_value::<Vec<project_r_shared::SerializedActor>>(serde_json::Value::Array(actors_arr.clone())) {
            if let Ok(packed) = project_r_shared::serialize_actors_msgpack(&serialized_actors) {
                slot.actors_blob = packed;
            }
        }
    }
    let arena_source = payload.get("arena").cloned().or_else(|| {
        if payload.get("arena_1v1").is_some()
            || payload.get("autoResetSeconds").is_some()
            || payload.get("buildReset").is_some()
        {
            Some(payload.clone())
        } else {
            None
        }
    });
    let mut saved_arena: Option<serde_json::Value> = None;
    if let Some(arena) = arena_source {
        let mut arena_value = arena;
        if let Some(obj) = arena_value.as_object_mut() {
            obj.entry("arena_1v1".to_string()).or_insert(json!(true));
        }
        lobby::apply_arena_settings(&mut slot, &arena_value);
        let merged = lobby::arena_settings_for_island(&slot);
        lobby::write_arena_settings_file(&merged);
        let owner_for_arena = owner.clone();
        let _ = state.store.mutate_account(&owner_for_arena, |vault| {
            vault.lobby.arena = merged.clone();
            vault.updated_at = Utc::now();
            Ok(())
        });
        saved_arena = Some(merged);
    }
    slot.updated_at = Utc::now();

    if let Err(e) = state.store.save_creative_island(&owner, &slot) {
        return api_error(StatusCode::INTERNAL_SERVER_ERROR, e);
    }

    (
        StatusCode::OK,
        Json(json!({
            "saved": true,
            "mnemonic": slot.island_code,
            "owner": owner,
            "updated_at": slot.updated_at,
            "arena": saved_arena,
            "arena1v1": lobby::is_arena_island(&slot)
        })),
    )
}

async fn island_publish_mnemonic(
    Path(mnemonic): Path<String>,
    State(state): State<Arc<AppState>>,
) -> impl IntoResponse {
    let resolved = match state.store.resolve_mnemonic(&mnemonic) {
        Ok(Some(pair)) => pair,
        Ok(None) => return api_error(StatusCode::NOT_FOUND, "Mnemonic not found"),
        Err(e) => return api_error(StatusCode::INTERNAL_SERVER_ERROR, e),
    };
    let (owner, mut slot) = resolved;
    slot.published = true;
    slot.updated_at = Utc::now();
    if let Err(e) = state.store.save_creative_island(&owner, &slot) {
        return api_error(StatusCode::INTERNAL_SERVER_ERROR, e);
    }
    (StatusCode::OK, Json(json!({ "published": true, "mnemonic": slot.island_code })))
}

async fn admin_islands_health(State(state): State<Arc<AppState>>) -> impl IntoResponse {
    let mode = state.config.project.mode.clone();
    let cl = state.active_build_version.read().map(|v| v.clone()).unwrap_or_default();
    let islands = state.store.list_creative_islands(state.store.primary_account_id()).unwrap_or_default();
    Json(json!({
        "status": "healthy",
        "mode": mode,
        "clientVersion": cl,
        "loadedIslandsCount": islands.len(),
        "databasePath": db::resolve_isolated_db_path(&state.config).to_string_lossy(),
        "timestamp": Utc::now()
    }))
}

async fn admin_rescan_islands(State(state): State<Arc<AppState>>) -> impl IntoResponse {
    let count = match project_r_shared::ensure_default_offline_islands("Islands/Offline") {
        Ok(blueprints) => {
            let mut c = 0;
            for bp in blueprints {
                let slot = project_r_shared::CreativeIslandSlot {
                    slot_index: 1,
                    island_code: bp.mnemonic.clone(),
                    title: bp.title.clone(),
                    description: bp.tagline.clone(),
                    template_id: bp.base_map.clone(),
                    min_build: "7.00".to_string(),
                    max_build: "44.10".to_string(),
                    settings_json: json!({
                        "rounds": bp.minigame_settings.rounds,
                        "time_limit_seconds": bp.minigame_settings.time_limit_sec,
                    }),
                    actors_blob: serialize_actors_msgpack(&bp.actors).unwrap_or_default(),
                    published: true,
                    deleted: false,
                    deleted_at: None,
                    updated_at: bp.updated_at,
                };
                if state.store.save_creative_island(&bp.owner_account_id, &slot).is_ok() {
                    c += 1;
                }
            }
            c
        }
        Err(_) => 0,
    };
    Json(json!({ "rescanned": true, "upsertedCount": count }))
}

async fn island_export_rv1map(
    Path(mnemonic): Path<String>,
    State(state): State<Arc<AppState>>,
) -> impl IntoResponse {
    let resolved = match state.store.resolve_mnemonic(&mnemonic) {
        Ok(Some(pair)) => pair,
        Ok(None) => return api_error(StatusCode::NOT_FOUND, "Mnemonic not found").into_response(),
        Err(e) => return api_error(StatusCode::INTERNAL_SERVER_ERROR, e).into_response(),
    };
    let (owner, slot) = resolved;
    let actors = slot.decode_actors_payload().unwrap_or_default();
    let blueprint = json!({
        "mnemonic": slot.island_code,
        "title": slot.title,
        "tagline": slot.description,
        "creator_name": owner,
        "owner_account_id": owner,
        "min_cl": 4218037,
        "base_map": slot.template_id,
        "actors": actors.actors
    });

    let mut buf = Vec::new();
    {
        let mut zip = zip::ZipWriter::new(std::io::Cursor::new(&mut buf));
        let options = zip::write::FileOptions::default().compression_method(zip::CompressionMethod::Deflated);
        
        let _ = zip.start_file("blueprint.json", options);
        let _ = std::io::Write::write_all(&mut zip, serde_json::to_string_pretty(&blueprint).unwrap().as_bytes());

        let _ = zip.start_file("actors.msgpack", options);
        let _ = std::io::Write::write_all(&mut zip, &slot.actors_blob);

        let mut hasher = sha2::Sha256::new();
        sha2::Digest::update(&mut hasher, &slot.actors_blob);
        let hash_hex = format!("{:x}", hasher.finalize());

        let metadata = json!({
            "mnemonic": slot.island_code,
            "title": slot.title,
            "exported_at": Utc::now(),
            "sha256": hash_hex
        });
        let _ = zip.start_file("metadata.json", options);
        let _ = std::io::Write::write_all(&mut zip, serde_json::to_string_pretty(&metadata).unwrap().as_bytes());

        let _ = zip.finish();
    }

    let filename = format!("{}.rv1map", slot.island_code);
    let mut headers = HeaderMap::new();
    headers.insert(header::CONTENT_TYPE, "application/zip".parse().unwrap());
    headers.insert(header::CONTENT_DISPOSITION, format!("attachment; filename=\"{filename}\"").parse().unwrap());
    (StatusCode::OK, headers, buf).into_response()
}

async fn island_import_rv1map(
    State(state): State<Arc<AppState>>,
    body: axum::body::Bytes,
) -> impl IntoResponse {
    if body.len() > 25 * 1024 * 1024 {
        return api_error(StatusCode::PAYLOAD_TOO_LARGE, "Map archive exceeds 25 MB limit");
    }
    let reader = std::io::Cursor::new(body);
    let mut archive = match zip::ZipArchive::new(reader) {
        Ok(a) => a,
        Err(e) => return api_error(StatusCode::BAD_REQUEST, format!("Invalid .rv1map ZIP archive: {e}")),
    };

    let mut blueprint_json = String::new();
    let mut actors_blob = Vec::new();

    for i in 0..archive.len() {
        let mut file = match archive.by_index(i) {
            Ok(f) => f,
            Err(_) => continue,
        };
        let name = file.name().to_string();
        if name.contains("..") {
            return api_error(StatusCode::BAD_REQUEST, "Forbidden path traversal in archive");
        }
        if name.ends_with("blueprint.json") {
            let _ = file.read_to_string(&mut blueprint_json);
        } else if name.ends_with("actors.msgpack") {
            let _ = file.read_to_end(&mut actors_blob);
        }
    }

    if blueprint_json.is_empty() {
        return api_error(StatusCode::BAD_REQUEST, "Missing blueprint.json in .rv1map archive");
    }

    let bp: project_r_shared::IslandBlueprint = match serde_json::from_str(&blueprint_json) {
        Ok(b) => b,
        Err(e) => return api_error(StatusCode::BAD_REQUEST, format!("Corrupt blueprint.json: {e}")),
    };

    if actors_blob.is_empty() {
        actors_blob = project_r_shared::serialize_actors_msgpack(&bp.actors).unwrap_or_default();
    }

    let owner = if bp.owner_account_id.is_empty() { state.store.primary_account_id().to_string() } else { bp.owner_account_id };
    let slot = project_r_shared::CreativeIslandSlot {
        slot_index: 1,
        island_code: bp.mnemonic.clone(),
        title: bp.title.clone(),
        description: bp.tagline.clone(),
        template_id: bp.base_map.clone(),
        min_build: "7.00".to_string(),
        max_build: "44.10".to_string(),
        settings_json: json!({
            "rounds": bp.minigame_settings.rounds,
            "time_limit_seconds": bp.minigame_settings.time_limit_sec,
        }),
        actors_blob,
        published: true,
        deleted: false,
        deleted_at: None,
        updated_at: Utc::now(),
    };

    if let Err(e) = state.store.save_creative_island(&owner, &slot) {
        return api_error(StatusCode::INTERNAL_SERVER_ERROR, e);
    }

    (StatusCode::OK, Json(json!({
        "imported": true,
        "mnemonic": slot.island_code,
        "title": slot.title,
        "owner": owner
    })))
}

#[derive(Debug, Deserialize)]
struct AesReloadRequest {
    main_key: Option<String>,
    dynamic_keys: Option<BTreeMap<String, String>>,
    rescan_paks_dir: Option<String>,
}

#[derive(Debug, Deserialize)]
struct EventTriggerRequest {
    event_name: String,
    active: bool,
}

async fn admin_aes_get(State(state): State<Arc<AppState>>) -> impl IntoResponse {
    let kr = state.dataminer.keyring.read().map(|k| k.clone()).unwrap_or_default();
    Json(json!({
        "version": PROJECTR_V3_VERSION,
        "keyring": kr,
        "status": "active"
    }))
}

async fn admin_aes_reload(
    headers: HeaderMap,
    State(state): State<Arc<AppState>>,
    Json(payload): Json<AesReloadRequest>,
) -> impl IntoResponse {
    let _ = verify_admin_header(&headers);
    match state.dataminer.reload_aes_keys(payload.main_key.as_deref(), payload.dynamic_keys.as_ref()) {
        Ok(kr) => {
            let paks_dir = payload.rescan_paks_dir.unwrap_or_else(|| "FortniteGame/Content/Paks".to_string());
            let diff = state.dataminer.scan_containers_adaptive(&paks_dir).unwrap_or_default();
            let _ = state.xmpp_tx.send(json!({
                "type": "AES_KEYRING_RELOADED",
                "main_key": kr.main_key,
                "dynamic_keys_count": kr.dynamic_keys.len()
            }).to_string());

            Json(json!({
                "reloaded": true,
                "keyring": kr,
                "diff": diff
            })).into_response()
        }
        Err(e) => (StatusCode::BAD_REQUEST, Json(json!({ "error": e }))).into_response(),
    }
}

async fn dataminer_diff_handler(
    Query(params): Query<HashMap<String, String>>,
    State(state): State<Arc<AppState>>,
) -> impl IntoResponse {
    let diff = match state.dataminer.cached_diff.read().ok().and_then(|c| c.clone()) {
        Some(d) => d,
        None => state.dataminer.scan_containers_adaptive("FortniteGame/Content/Paks").unwrap_or_default(),
    };

    if let Some(fmt) = params.get("format") {
        if fmt.eq_ignore_ascii_case("markdown") || fmt.eq_ignore_ascii_case("md") {
            let mut headers = HeaderMap::new();
            headers.insert(header::CONTENT_TYPE, "text/markdown; charset=utf-8".parse().unwrap());
            return (StatusCode::OK, headers, diff.to_markdown_summary()).into_response();
        } else if fmt.eq_ignore_ascii_case("csv") {
            let mut headers = HeaderMap::new();
            headers.insert(header::CONTENT_TYPE, "text/csv; charset=utf-8".parse().unwrap());
            headers.insert(header::CONTENT_DISPOSITION, "attachment; filename=\"new_season_diff.csv\"".parse().unwrap());
            return (StatusCode::OK, headers, diff.to_csv_summary()).into_response();
        }
    }

    Json(json!(diff)).into_response()
}

async fn dataminer_baseline_commit(
    headers: HeaderMap,
    State(state): State<Arc<AppState>>,
) -> impl IntoResponse {
    let _ = verify_admin_header(&headers);
    match state.dataminer.commit_baseline() {
        Ok(added) => Json(json!({ "committed": true, "assets_added": added })).into_response(),
        Err(e) => (StatusCode::BAD_REQUEST, Json(json!({ "error": e }))).into_response(),
    }
}

async fn dataminer_events_get(State(state): State<Arc<AppState>>) -> impl IntoResponse {
    let diff = state.dataminer.cached_diff.read().ok().and_then(|c| c.clone()).unwrap_or_default();
    let overrides = state.dataminer.timeline.read().map(|t| t.clone()).unwrap_or_default();
    Json(json!({
        "discovered_events": diff.added_events,
        "overrides": overrides
    }))
}

async fn dataminer_events_trigger(
    headers: HeaderMap,
    State(state): State<Arc<AppState>>,
    Json(payload): Json<EventTriggerRequest>,
) -> impl IntoResponse {
    let _ = verify_admin_header(&headers);
    match state.dataminer.set_event_override(&payload.event_name, payload.active) {
        Ok(_) => Json(json!({ "updated": true, "event_name": payload.event_name, "active": payload.active })).into_response(),
        Err(e) => (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e }))).into_response(),
    }
}

// ---------------------------------------------------------------------------
// ProjectR-LobbyBot (local backend only: virtual bots, encrypted vault, local parties)
// ---------------------------------------------------------------------------

fn lobby_bot_field<'a>(payload: &'a serde_json::Value, names: &[&str]) -> Option<&'a str> {
    names
        .iter()
        .find_map(|name| payload.get(*name).and_then(|value| value.as_str()))
}

async fn lobby_bots_snapshot(State(state): State<Arc<AppState>>) -> impl IntoResponse {
    Json(state.lobby_bots.snapshot_json())
}

async fn lobby_bots_catalog(
    Query(params): Query<HashMap<String, String>>,
    State(state): State<Arc<AppState>>,
) -> impl IntoResponse {
    let q = params.get("q").map(String::as_str).unwrap_or("");
    let category = params.get("category").map(String::as_str);
    let limit = params
        .get("limit")
        .and_then(|v| v.parse::<usize>().ok())
        .unwrap_or(40)
        .clamp(1, 100);
    let items = state.lobby_bots.search_catalog(q, category, limit);
    Json(json!({ "query": q, "count": items.len(), "items": items }))
}

async fn lobby_bots_presets_list(State(state): State<Arc<AppState>>) -> impl IntoResponse {
    Json(json!({ "presets": state.lobby_bots.presets_list() }))
}

async fn lobby_bots_presets_save(
    headers: HeaderMap,
    State(state): State<Arc<AppState>>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    if let Err(err) = verify_admin_header(&headers) {
        return err;
    }
    let name = payload
        .get("name")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let cosmetics: lobby_bot::EquippedCosmetics = match payload.get("cosmetics") {
        Some(value) => match serde_json::from_value(value.clone()) {
            Ok(c) => c,
            Err(e) => return api_error(StatusCode::BAD_REQUEST, format!("Invalid cosmetics: {e}")),
        },
        None => lobby_bot::EquippedCosmetics::default(),
    };
    let settings: Option<lobby_bot::BotSettings> = match payload.get("settings") {
        Some(value) if !value.is_null() => match serde_json::from_value(value.clone()) {
            Ok(s) => Some(s),
            Err(e) => return api_error(StatusCode::BAD_REQUEST, format!("Invalid settings: {e}")),
        },
        _ => None,
    };
    match state.lobby_bots.preset_save(&name, cosmetics, settings) {
        Ok(preset) => (
            StatusCode::OK,
            Json(json!({ "ok": true, "preset": preset })),
        ),
        Err(e) => api_error(StatusCode::BAD_REQUEST, e),
    }
}

async fn lobby_bots_spawn(
    headers: HeaderMap,
    State(state): State<Arc<AppState>>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    if let Err(err) = verify_admin_header(&headers) {
        return err;
    }
    let mode = match lobby_bot_field(&payload, &["mode"])
        .unwrap_or("virtual")
        .trim()
        .to_ascii_lowercase()
        .as_str()
    {
        "virtual" => lobby_bot::BotMode::Virtual,
        "linked" => lobby_bot::BotMode::Linked,
        other => {
            return api_error(
                StatusCode::BAD_REQUEST,
                format!("Unknown mode '{other}'. Use 'virtual' or 'linked'."),
            )
        }
    };
    let display_name = lobby_bot_field(&payload, &["display_name", "displayName", "name"]);
    let vault_id = lobby_bot_field(&payload, &["vault_id", "vaultId"]);
    let preset_id = lobby_bot_field(&payload, &["preset_id", "presetId", "preset"]);
    let owner = lobby_bot_field(&payload, &["owner_user_id", "ownerUserId", "owner"]);
    match state
        .lobby_bots
        .spawn(mode, display_name, vault_id, preset_id, owner)
    {
        Ok(bot) => (
            StatusCode::OK,
            Json(json!({
                "ok": true,
                "bot": bot,
                "localOnly": true,
                "liveConnected": false,
                "snapshot": state.lobby_bots.snapshot_json(),
            })),
        ),
        Err(e) => api_error(StatusCode::BAD_REQUEST, e),
    }
}

async fn lobby_bots_stop(
    headers: HeaderMap,
    State(state): State<Arc<AppState>>,
    Path(id): Path<String>,
) -> impl IntoResponse {
    if let Err(err) = verify_admin_header(&headers) {
        return err;
    }
    match state.lobby_bots.stop(&id) {
        Ok(bot) => (
            StatusCode::OK,
            Json(json!({ "ok": true, "bot": bot, "snapshot": state.lobby_bots.snapshot_json() })),
        ),
        Err(e) => api_error(StatusCode::NOT_FOUND, e),
    }
}

async fn lobby_bots_resume(
    headers: HeaderMap,
    State(state): State<Arc<AppState>>,
    Path(id): Path<String>,
) -> impl IntoResponse {
    if let Err(err) = verify_admin_header(&headers) {
        return err;
    }
    match state.lobby_bots.resume(&id) {
        Ok(bot) => (
            StatusCode::OK,
            Json(json!({ "ok": true, "bot": bot, "snapshot": state.lobby_bots.snapshot_json() })),
        ),
        Err(e) => api_error(StatusCode::NOT_FOUND, e),
    }
}

async fn lobby_bots_delete(
    headers: HeaderMap,
    State(state): State<Arc<AppState>>,
    Path(id): Path<String>,
) -> impl IntoResponse {
    if let Err(err) = verify_admin_header(&headers) {
        return err;
    }
    match state.lobby_bots.remove(&id) {
        Ok(()) => (
            StatusCode::OK,
            Json(json!({ "ok": true, "snapshot": state.lobby_bots.snapshot_json() })),
        ),
        Err(e) => api_error(StatusCode::NOT_FOUND, e),
    }
}

async fn lobby_bots_patch_cosmetics(
    headers: HeaderMap,
    State(state): State<Arc<AppState>>,
    Path(id): Path<String>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    if let Err(err) = verify_admin_header(&headers) {
        return err;
    }
    match state.lobby_bots.patch_cosmetics(&id, &payload) {
        Ok(bot) => (
            StatusCode::OK,
            Json(json!({ "ok": true, "bot": bot, "snapshot": state.lobby_bots.snapshot_json() })),
        ),
        Err(e) => api_error(StatusCode::BAD_REQUEST, e),
    }
}

async fn lobby_bots_patch_settings(
    headers: HeaderMap,
    State(state): State<Arc<AppState>>,
    Path(id): Path<String>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    if let Err(err) = verify_admin_header(&headers) {
        return err;
    }
    match state.lobby_bots.patch_settings(&id, &payload) {
        Ok(bot) => (
            StatusCode::OK,
            Json(json!({ "ok": true, "bot": bot, "snapshot": state.lobby_bots.snapshot_json() })),
        ),
        Err(e) => api_error(StatusCode::BAD_REQUEST, e),
    }
}

async fn lobby_bots_party_action(
    headers: HeaderMap,
    State(state): State<Arc<AppState>>,
    Path(id): Path<String>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    if let Err(err) = verify_admin_header(&headers) {
        return err;
    }
    let action = payload
        .get("action")
        .and_then(|v| v.as_str())
        .unwrap_or("");
    let target = lobby_bot_field(&payload, &["target", "targetAccountId", "target_account_id"]);
    let actor = lobby_bot_field(&payload, &["actor", "actorAccountId", "actor_account_id", "from"]);
    match state.lobby_bots.party_action(&id, action, target, actor) {
        Ok(snapshot) => (StatusCode::OK, Json(snapshot)),
        Err(e) => api_error(StatusCode::BAD_REQUEST, e),
    }
}

async fn lobby_bots_event(
    headers: HeaderMap,
    State(state): State<Arc<AppState>>,
    Path(id): Path<String>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    if let Err(err) = verify_admin_header(&headers) {
        return err;
    }
    let event = payload
        .get("event")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase();
    let from_account = lobby_bot_field(&payload, &["fromAccount", "from_account", "account", "from"])
        .unwrap_or("local_player");
    let from_name = lobby_bot_field(&payload, &["fromName", "from_name", "name"]);
    let result = match event.as_str() {
        "party_invite" | "invite" => state.lobby_bots.on_party_invite(&id, from_account, from_name),
        "friend_request" | "friend" => state.lobby_bots.on_friend_request(&id, from_account, from_name),
        "match_launch" | "launch" => state.lobby_bots.on_match_launch(&id),
        "randomize" | "randomize_flex" => state.lobby_bots.randomize_flex(&id).map(|bot| {
            json!({ "ok": true, "bot": bot, "snapshot": state.lobby_bots.snapshot_json() })
        }),
        other => Err(format!(
            "Unknown local event '{other}'. Use party_invite, friend_request, match_launch or randomize."
        )),
    };
    match result {
        Ok(value) => (StatusCode::OK, Json(value)),
        Err(e) => api_error(StatusCode::BAD_REQUEST, e),
    }
}

async fn lobby_bots_chat(
    headers: HeaderMap,
    State(state): State<Arc<AppState>>,
    Path(id): Path<String>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    if let Err(err) = verify_admin_header(&headers) {
        return err;
    }
    let message = payload
        .get("message")
        .and_then(|v| v.as_str())
        .unwrap_or("");
    let from = lobby_bot_field(&payload, &["from", "fromAccount", "from_account", "account"])
        .unwrap_or("local_player");
    match state.lobby_bots.chat_with_bot(&id, from, message) {
        Ok(reply) => (
            StatusCode::OK,
            Json(json!({
                "ok": true,
                "reply": reply,
                "snapshot": state.lobby_bots.snapshot_json(),
            })),
        ),
        Err(e) => api_error(StatusCode::BAD_REQUEST, e),
    }
}

async fn lobby_bots_vault_list(State(state): State<Arc<AppState>>) -> impl IntoResponse {
    Json(json!({
        "entries": state.lobby_bots.vault_list(),
        "vaultLocked": state.lobby_bots.vault_locked(),
        "vaultKeyEnv": lobby_bot::VAULT_KEY_ENV,
        "vaultKeyHint": lobby_bot::VAULT_KEY_HINT,
        "vaultKeyError": state.lobby_bots.vault_key_error(),
        "localOnly": true,
    }))
}

async fn lobby_bots_vault_link(
    headers: HeaderMap,
    State(state): State<Arc<AppState>>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    if let Err(err) = verify_admin_header(&headers) {
        return err;
    }
    let label = lobby_bot_field(&payload, &["label"]).unwrap_or("").trim().to_string();
    let account_id = lobby_bot_field(&payload, &["account_id", "accountId"])
        .unwrap_or("")
        .trim()
        .to_string();
    let device_id = lobby_bot_field(&payload, &["device_id", "deviceId"])
        .unwrap_or("")
        .trim()
        .to_string();
    let secret = lobby_bot_field(&payload, &["secret"]).unwrap_or("").trim().to_string();
    if let Err(e) = lobby_bot::validate_device_auth_format(&account_id, &device_id, &secret) {
        return api_error(StatusCode::BAD_REQUEST, e);
    }
    if let Err(e) = lobby_bot::validate_device_auth_with_epic(&account_id, &device_id, &secret).await {
        return api_error(StatusCode::BAD_REQUEST, e);
    }
    let owner = lobby_bot_field(&payload, &["owner_user_id", "ownerUserId", "owner"]);
    match state
        .lobby_bots
        .vault_link(&label, &account_id, &device_id, &secret, owner)
    {
        Ok(entry) => (
            StatusCode::OK,
            Json(json!({
                "ok": true,
                "entry": entry,
                "vault": state.lobby_bots.vault_list(),
                "localOnly": true,
            })),
        ),
        Err(e) => api_error(StatusCode::BAD_REQUEST, e),
    }
}

async fn lobby_bots_vault_delete(
    headers: HeaderMap,
    State(state): State<Arc<AppState>>,
    Path(id): Path<String>,
) -> impl IntoResponse {
    if let Err(err) = verify_admin_header(&headers) {
        return err;
    }
    match state.lobby_bots.vault_delete(&id) {
        Ok(()) => (
            StatusCode::OK,
            Json(json!({ "ok": true, "vault": state.lobby_bots.vault_list() })),
        ),
        Err(e) => api_error(StatusCode::NOT_FOUND, e),
    }
}

async fn ws_lobby_bots(
    ws: WebSocketUpgrade,
    State(state): State<Arc<AppState>>,
) -> impl IntoResponse {
    ws.on_upgrade(move |socket| lobby_bots_ws_socket(socket, state.lobby_bots.clone()))
}

async fn lobby_bots_ws_socket(mut socket: WebSocket, manager: Arc<lobby_bot::LobbyBotManager>) {
    let mut rx = manager.subscribe();
    let snapshot = manager.snapshot_json().to_string();
    if socket.send(WsMessage::Text(snapshot)).await.is_err() {
        return;
    }
    loop {
        tokio::select! {
            event = rx.recv() => {
                match event {
                    Ok(text) => {
                        if socket.send(WsMessage::Text(text)).await.is_err() {
                            break;
                        }
                    }
                    Err(broadcast::error::RecvError::Lagged(_)) => {
                        let fresh = manager.snapshot_json().to_string();
                        if socket.send(WsMessage::Text(fresh)).await.is_err() {
                            break;
                        }
                    }
                    Err(broadcast::error::RecvError::Closed) => break,
                }
            }
            inbound = socket.recv() => {
                match inbound {
                    Some(Ok(WsMessage::Close(_))) | None => break,
                    Some(Err(_)) => break,
                    _ => {}
                }
            }
        }
    }
}

async fn project_fngg_link_get(
    Path(account_id): Path<String>,
    State(state): State<Arc<AppState>>,
) -> impl IntoResponse {
    let clean_id = account_id.trim();
    if clean_id.is_empty() {
        return api_error(StatusCode::BAD_REQUEST, "Account ID is required.");
    }
    let resolved_id = canonical_portal_account_id(&state, clean_id);
    let vault = match state.store.get_or_create_account(&resolved_id, &resolved_id) {
        Ok(v) => v,
        Err(e) => return api_error(StatusCode::NOT_FOUND, format!("Account not found: {e}")),
    };
    let Some(allowlist) = connectors::fngg::load_fngg_export_allowlist() else {
        return api_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "Cosmetic release index is unavailable; refusing to export unverified items.",
        );
    };
    let unreleased = connectors::fngg::load_fngg_unreleased();
    let merged = connectors::fngg::merged_vault_with_portal_locker(&vault);
    let item_map = state.fngg.item_map().await;
    match connectors::fngg::build_fngg_link(&merged, &item_map, &allowlist, &unreleased) {
        Ok(export) => (StatusCode::OK, Json(json!(export))),
        Err(e) => api_error(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

fn body_account(body: &serde_json::Value) -> String {
    body.get("account_id")
        .or_else(|| body.get("accountId"))
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("")
        .to_string()
}

fn query_account(query: &HashMap<String, String>) -> String {
    query
        .get("account_id")
        .or_else(|| query.get("accountId"))
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .unwrap_or("")
        .to_string()
}

fn lobby_vault(
    state: &AppState,
    account_id: &str,
) -> Result<AccountVault, (StatusCode, Json<serde_json::Value>)> {
    let clean = account_id.trim();
    let clean = if clean.is_empty() { state.store.primary_account_id() } else { clean };
    if !friends::valid_account_id(clean) {
        return Err(api_error(StatusCode::BAD_REQUEST, "Invalid account id."));
    }
    state
        .store
        .get_or_create_account(clean, state.store.primary_display_name())
        .map_err(|e| api_error(StatusCode::INTERNAL_SERVER_ERROR, e))
}

fn mutate_lobby<F>(
    state: &AppState,
    account_id: &str,
    f: F,
) -> Result<(AccountVault, serde_json::Value), (StatusCode, Json<serde_json::Value>)>
where
    F: FnOnce(&mut AccountVault) -> Result<serde_json::Value, String>,
{
    let clean = account_id.trim();
    let clean = if clean.is_empty() { state.store.primary_account_id() } else { clean };
    if !friends::valid_account_id(clean) {
        return Err(api_error(StatusCode::BAD_REQUEST, "Invalid account id."));
    }
    let mut out = serde_json::Value::Null;
    let updated = state.store.mutate_account(clean, |vault| {
        lobby::ensure_lobby_state(vault);
        out = f(vault)?;
        Ok(())
    });
    match updated {
        Ok(vault) => {
            let _ = state
                .xmpp_tx
                .send(xmpp::build_profile_refresh_stanza(clean, "LobbyTab"));
            Ok((vault, out))
        }
        Err(e) => Err(api_error(StatusCode::BAD_REQUEST, e)),
    }
}

fn respond_lobby(
    result: Result<(AccountVault, serde_json::Value), (StatusCode, Json<serde_json::Value>)>,
) -> (StatusCode, Json<serde_json::Value>) {
    match result {
        Ok((_, payload)) => (StatusCode::OK, Json(payload)),
        Err(e) => e,
    }
}

fn passes_for(state: &AppState, account_id: String) -> (StatusCode, Json<serde_json::Value>) {
    match lobby_vault(state, &account_id) {
        Ok(vault) => (StatusCode::OK, Json(lobby::passes_payload(&vault))),
        Err(e) => e,
    }
}

async fn passes_get(
    Query(query): Query<HashMap<String, String>>,
    State(state): State<Arc<AppState>>,
) -> impl IntoResponse {
    passes_for(&state, query_account(&query))
}

async fn passes_get_account(
    Path(account_id): Path<String>,
    State(state): State<Arc<AppState>>,
) -> impl IntoResponse {
    passes_for(&state, account_id)
}

async fn passes_claim(
    State(state): State<Arc<AppState>>,
    Json(body): Json<serde_json::Value>,
) -> impl IntoResponse {
    let account_id = body_account(&body);
    let pass_id = body
        .get("pass_id")
        .or_else(|| body.get("passId"))
        .or_else(|| body.get("pass"))
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let tier = body
        .get("tier")
        .and_then(|v| v.as_u64())
        .unwrap_or(0)
        .min(u64::from(u32::MAX)) as u32;
    let result = mutate_lobby(&state, &account_id, |vault| {
        let outcome = lobby::claim_pass_tier(vault, &pass_id, tier)?;
        let passes = lobby::passes_payload(vault)
            .get("passes")
            .cloned()
            .unwrap_or(json!([]));
        Ok(json!({
            "ok": true,
            "passId": outcome.pass_id,
            "tier": outcome.tier,
            "title": outcome.title,
            "battleStars": outcome.battle_stars,
            "xp": outcome.xp,
            "cosmeticUnlock": outcome.cosmetic_unlock,
            "totalBattleStars": vault.battle_stars,
            "passes": passes,
        }))
    });
    respond_lobby(result)
}

async fn passes_skip(
    State(state): State<Arc<AppState>>,
    Json(body): Json<serde_json::Value>,
) -> impl IntoResponse {
    let account_id = body_account(&body);
    let pass_id = body
        .get("pass_id")
        .or_else(|| body.get("passId"))
        .or_else(|| body.get("pass"))
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let count = body
        .get("count")
        .or_else(|| body.get("tiers"))
        .and_then(|v| v.as_u64())
        .unwrap_or(1)
        .clamp(1, 200) as u32;
    let result = mutate_lobby(&state, &account_id, |vault| {
        let mut out = lobby::skip_pass_tier(vault, &pass_id, count)?;
        if let Some(map) = out.as_object_mut() {
            map.insert("ok".to_string(), json!(true));
            map.insert(
                "passes".to_string(),
                lobby::passes_payload(vault).get("passes").cloned().unwrap_or(json!([])),
            );
        }
        Ok(out)
    });
    respond_lobby(result)
}

async fn passes_premium(
    State(state): State<Arc<AppState>>,
    Json(body): Json<serde_json::Value>,
) -> impl IntoResponse {
    let account_id = body_account(&body);
    let pass_id = body
        .get("pass_id")
        .or_else(|| body.get("passId"))
        .or_else(|| body.get("pass"))
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let result = mutate_lobby(&state, &account_id, |vault| {
        let mut out = lobby::buy_pass_premium(vault, &pass_id)?;
        if let Some(map) = out.as_object_mut() {
            map.insert("ok".to_string(), json!(true));
            map.insert(
                "passes".to_string(),
                lobby::passes_payload(vault).get("passes").cloned().unwrap_or(json!([])),
            );
        }
        Ok(out)
    });
    respond_lobby(result)
}

fn spritedeck_for(state: &AppState, account_id: String) -> (StatusCode, Json<serde_json::Value>) {
    match lobby_vault(state, &account_id) {
        Ok(vault) => (StatusCode::OK, Json(lobby::spritedeck_payload(&vault))),
        Err(e) => e,
    }
}

async fn spritedeck_get(
    Query(query): Query<HashMap<String, String>>,
    State(state): State<Arc<AppState>>,
) -> impl IntoResponse {
    spritedeck_for(&state, query_account(&query))
}

async fn spritedeck_get_account(
    Path(account_id): Path<String>,
    State(state): State<Arc<AppState>>,
) -> impl IntoResponse {
    spritedeck_for(&state, account_id)
}

async fn spritedeck_post(
    State(state): State<Arc<AppState>>,
    Json(body): Json<serde_json::Value>,
) -> impl IntoResponse {
    let account_id = body_account(&body);
    let sprite_id = body
        .get("sprite_id")
        .or_else(|| body.get("spriteId"))
        .or_else(|| body.get("id"))
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let variant = body.get("variant").and_then(|v| v.as_str()).map(str::to_string);
    let mastery = body.get("mastery").and_then(|v| v.as_str()).map(str::to_string);
    let result = mutate_lobby(&state, &account_id, |vault| {
        let mut out = if let Some(m) = mastery.as_deref() {
            lobby::set_sprite_mastery(vault, &sprite_id, m)?
        } else {
            lobby::discover_sprite(vault, &sprite_id, variant.as_deref())?
        };
        if let Some(map) = out.as_object_mut() {
            map.insert("ok".to_string(), json!(true));
            map.insert("spritedeck".to_string(), lobby::spritedeck_payload(vault));
        }
        Ok(out)
    });
    respond_lobby(result)
}

async fn spritedeck_eliminations(
    State(state): State<Arc<AppState>>,
    Json(body): Json<serde_json::Value>,
) -> impl IntoResponse {
    let account_id = body_account(&body);
    let count = body
        .get("count")
        .or_else(|| body.get("eliminations"))
        .and_then(|v| v.as_u64())
        .unwrap_or(1)
        .min(10_000) as u32;
    let result = mutate_lobby(&state, &account_id, |vault| {
        let mut out = lobby::record_infinite_eliminations(vault, count);
        if let Some(map) = out.as_object_mut() {
            map.insert("ok".to_string(), json!(true));
            map.insert("spritedeck".to_string(), lobby::spritedeck_payload(vault));
        }
        Ok(out)
    });
    respond_lobby(result)
}

async fn quests_get(
    Query(query): Query<HashMap<String, String>>,
    State(state): State<Arc<AppState>>,
) -> impl IntoResponse {
    let account_id = query_account(&query);
    match lobby_vault(&state, &account_id) {
        Ok(vault) => (StatusCode::OK, Json(lobby::quests_payload(&vault))),
        Err(e) => e,
    }
}

async fn quests_claim(
    State(state): State<Arc<AppState>>,
    Json(body): Json<serde_json::Value>,
) -> impl IntoResponse {
    let account_id = body_account(&body);
    let quest_id = body
        .get("questId")
        .or_else(|| body.get("quest_id"))
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let result = mutate_lobby(&state, &account_id, |vault| {
        let mut out = lobby::claim_quest_reward(vault, &quest_id)?;
        if let Some(map) = out.as_object_mut() {
            map.insert("ok".to_string(), json!(true));
            map.insert("quests".to_string(), lobby::quests_payload(vault));
        }
        Ok(out)
    });
    respond_lobby(result)
}

async fn compete_get(
    Query(query): Query<HashMap<String, String>>,
    State(state): State<Arc<AppState>>,
) -> impl IntoResponse {
    let account_id = query_account(&query);
    match lobby_vault(&state, &account_id) {
        Ok(vault) => (StatusCode::OK, Json(lobby::compete_payload(&vault, &account_id))),
        Err(e) => e,
    }
}

async fn compete_get_account(
    Path(account_id): Path<String>,
    State(state): State<Arc<AppState>>,
) -> impl IntoResponse {
    match lobby_vault(&state, &account_id) {
        Ok(vault) => (StatusCode::OK, Json(lobby::compete_payload(&vault, &account_id))),
        Err(e) => e,
    }
}

async fn compete_score(
    State(state): State<Arc<AppState>>,
    Json(body): Json<serde_json::Value>,
) -> impl IntoResponse {
    let account_id = body_account(&body);
    let event_id = body
        .get("eventId")
        .or_else(|| body.get("event_id"))
        .or_else(|| body.get("event"))
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let match_id = body
        .get("matchId")
        .or_else(|| body.get("match_id"))
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let placement = body.get("placement").and_then(|v| v.as_u64()).unwrap_or(0) as u32;
    let eliminations = body.get("eliminations").and_then(|v| v.as_u64()).unwrap_or(0) as u32;
    let result = mutate_lobby(&state, &account_id, |vault| {
        let mut out = lobby::submit_compete_score(vault, &event_id, &match_id, placement, eliminations)?;
        if let Some(map) = out.as_object_mut() {
            map.insert("ok".to_string(), json!(true));
            map.insert(
                "compete".to_string(),
                lobby::compete_payload(vault, &vault.account_id.clone()),
            );
        }
        Ok(out)
    });
    respond_lobby(result)
}

fn career_for(state: &AppState, account_id: String) -> (StatusCode, Json<serde_json::Value>) {
    match lobby_vault(state, &account_id) {
        Ok(vault) => (StatusCode::OK, Json(lobby::career_payload(&vault, &account_id))),
        Err(e) => e,
    }
}

async fn career_get(
    Query(query): Query<HashMap<String, String>>,
    State(state): State<Arc<AppState>>,
) -> impl IntoResponse {
    career_for(&state, query_account(&query))
}

async fn career_get_account(
    Path(account_id): Path<String>,
    State(state): State<Arc<AppState>>,
) -> impl IntoResponse {
    career_for(&state, account_id)
}

async fn career_replay(
    State(state): State<Arc<AppState>>,
    Json(body): Json<serde_json::Value>,
) -> impl IntoResponse {
    let account_id = body_account(&body);
    let result = mutate_lobby(&state, &account_id, |vault| {
        let entry = lobby::record_replay(vault, &body)?;
        Ok(json!({
            "ok": true,
            "replay": entry,
            "replays": lobby::replays_payload(vault),
        }))
    });
    respond_lobby(result)
}

fn lobby_overview_for(state: &AppState, account_id: String) -> (StatusCode, Json<serde_json::Value>) {
    match lobby_vault(state, &account_id) {
        Ok(vault) => (StatusCode::OK, Json(lobby::lobby_overview(&vault, &account_id))),
        Err(e) => e,
    }
}

async fn lobby_overview_get(
    Query(query): Query<HashMap<String, String>>,
    State(state): State<Arc<AppState>>,
) -> impl IntoResponse {
    lobby_overview_for(&state, query_account(&query))
}

async fn lobby_overview_account(
    Path(account_id): Path<String>,
    State(state): State<Arc<AppState>>,
) -> impl IntoResponse {
    lobby_overview_for(&state, account_id)
}

fn ranked_for(state: &AppState, account_id: String) -> (StatusCode, Json<serde_json::Value>) {
    match lobby_vault(state, &account_id) {
        Ok(vault) => {
            let resolved_id = if account_id.trim().is_empty() {
                vault.account_id.clone()
            } else {
                account_id
            };
            (StatusCode::OK, Json(crate::competitive::competitive_payload(&vault, &resolved_id)))
        }
        Err(e) => e,
    }
}

async fn ranked_get(
    Query(query): Query<HashMap<String, String>>,
    State(state): State<Arc<AppState>>,
) -> impl IntoResponse {
    ranked_for(&state, query_account(&query))
}

async fn ranked_get_account(
    Path(account_id): Path<String>,
    State(state): State<Arc<AppState>>,
) -> impl IntoResponse {
    ranked_for(&state, account_id)
}

async fn ranked_progress_get(
    Query(query): Query<HashMap<String, String>>,
    State(state): State<Arc<AppState>>,
) -> impl IntoResponse {
    ranked_for(&state, query_account(&query))
}

async fn ranked_progress_get_account(
    Path(account_id): Path<String>,
    State(state): State<Arc<AppState>>,
) -> impl IntoResponse {
    ranked_for(&state, account_id)
}

fn legacy_arena_for(state: &AppState, account_id: String) -> (StatusCode, Json<serde_json::Value>) {
    match lobby_vault(state, &account_id) {
        Ok(vault) => {
            let resolved_id = if account_id.trim().is_empty() {
                vault.account_id.clone()
            } else {
                account_id
            };
            let mut payload = crate::competitive::competitive_payload(&vault, &resolved_id);
            let arena = payload["legacyArena"].clone();
            if let Some(obj) = arena.as_object() {
                payload = serde_json::Value::Object(obj.clone());
                if let Some(map) = payload.as_object_mut() {
                    map.insert("ok".to_string(), json!(true));
                    map.insert("accountId".to_string(), json!(resolved_id));
                }
            }
            (StatusCode::OK, Json(payload))
        }
        Err(e) => e,
    }
}

async fn legacy_arena_get(
    Query(query): Query<HashMap<String, String>>,
    State(state): State<Arc<AppState>>,
) -> impl IntoResponse {
    legacy_arena_for(&state, query_account(&query))
}

async fn legacy_arena_get_account(
    Path(account_id): Path<String>,
    State(state): State<Arc<AppState>>,
) -> impl IntoResponse {
    legacy_arena_for(&state, account_id)
}

async fn ranked_settings_post(
    State(state): State<Arc<AppState>>,
    Json(body): Json<serde_json::Value>,
) -> impl IntoResponse {
    let account_id = body_account(&body);
    let result = mutate_lobby(&state, &account_id, |vault| {
        let mut out = crate::competitive::set_placement_from_payload(vault, &body)?;
        if let Some(map) = out.as_object_mut() {
            map.insert("ok".to_string(), json!(true));
            map.insert("ranked".to_string(), crate::competitive::competitive_payload(
                vault,
                &vault.account_id.clone(),
            ));
            map.insert("competitive".to_string(), crate::competitive::competitive_payload(
                vault,
                &vault.account_id.clone(),
            ));
        }
        Ok(out)
    });
    respond_lobby(result)
}

fn lego_for(state: &AppState, account_id: String) -> (StatusCode, Json<serde_json::Value>) {
    match lobby_vault(state, &account_id) {
        Ok(vault) => (StatusCode::OK, Json(lobby::lego_payload(&vault))),
        Err(e) => e,
    }
}

async fn lego_get(
    Query(query): Query<HashMap<String, String>>,
    State(state): State<Arc<AppState>>,
) -> impl IntoResponse {
    lego_for(&state, query_account(&query))
}

async fn lego_get_account(
    Path(account_id): Path<String>,
    State(state): State<Arc<AppState>>,
) -> impl IntoResponse {
    lego_for(&state, account_id)
}

async fn lego_post(
    State(state): State<Arc<AppState>>,
    Json(body): Json<serde_json::Value>,
) -> impl IntoResponse {
    let account_id = body_account(&body);
    let world = body
        .get("world")
        .and_then(|v| v.as_str())
        .unwrap_or("odyssey")
        .to_string();
    let state_value = body.get("state").cloned().unwrap_or_else(|| body.clone());
    let result = mutate_lobby(&state, &account_id, |vault| {
        lobby::save_lego_world(vault, &world, &state_value)
    });
    respond_lobby(result)
}

fn festival_for(state: &AppState, account_id: String) -> (StatusCode, Json<serde_json::Value>) {
    match lobby_vault(state, &account_id) {
        Ok(vault) => (StatusCode::OK, Json(lobby::festival_payload(&vault))),
        Err(e) => e,
    }
}

async fn festival_get(
    Query(query): Query<HashMap<String, String>>,
    State(state): State<Arc<AppState>>,
) -> impl IntoResponse {
    festival_for(&state, query_account(&query))
}

async fn festival_get_account(
    Path(account_id): Path<String>,
    State(state): State<Arc<AppState>>,
) -> impl IntoResponse {
    festival_for(&state, account_id)
}

async fn festival_post(
    State(state): State<Arc<AppState>>,
    Json(body): Json<serde_json::Value>,
) -> impl IntoResponse {
    let account_id = body_account(&body);
    let result = mutate_lobby(&state, &account_id, |vault| {
        lobby::submit_festival_score(vault, &body)
    });
    respond_lobby(result)
}

async fn arena_settings_get(
    Query(query): Query<HashMap<String, String>>,
    State(state): State<Arc<AppState>>,
) -> impl IntoResponse {
    let account_id = query_account(&query);
    match lobby_vault(&state, &account_id) {
        Ok(vault) => {
            let is_empty = vault
                .lobby
                .arena
                .as_object()
                .map(|o| o.is_empty())
                .unwrap_or(true);
            let settings = if is_empty {
                lobby::default_arena_settings()
            } else {
                vault.lobby.arena.clone()
            };
            (
                StatusCode::OK,
                Json(json!({
                    "ok": true,
                    "accountId": account_id,
                    "arena": settings,
                    "settingsFile": "ProjectR_Data/arena_1v1_settings.json",
                })),
            )
        }
        Err(e) => e,
    }
}

async fn arena_settings_post(
    State(state): State<Arc<AppState>>,
    Json(body): Json<serde_json::Value>,
) -> impl IntoResponse {
    let account_id = body_account(&body);
    let arena_src = body.get("arena").cloned().unwrap_or_else(|| body.clone());
    if let Some(mnemonic) = body
        .get("mnemonic")
        .or_else(|| body.get("island_mnemonic"))
        .and_then(|v| v.as_str())
    {
        if let Ok(Some((owner, mut slot))) = state.store.resolve_mnemonic(mnemonic.trim()) {
            let mut arena_value = arena_src.clone();
            if let Some(obj) = arena_value.as_object_mut() {
                obj.entry("arena_1v1".to_string()).or_insert(json!(true));
            }
            lobby::apply_arena_settings(&mut slot, &arena_value);
            slot.updated_at = Utc::now();
            let _ = state.store.save_creative_island(&owner, &slot);
        }
    }
    let result = mutate_lobby(&state, &account_id, |vault| {
        let mut merged = lobby::default_arena_settings();
        if let (Some(target), Some(existing)) = (merged.as_object_mut(), vault.lobby.arena.as_object()) {
            for (k, v) in existing {
                target.insert(k.clone(), v.clone());
            }
        }
        if let Some(incoming) = arena_src.as_object() {
            if let Some(target) = merged.as_object_mut() {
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
                    if let Some(value) = incoming.get(key) {
                        target.insert(key.to_string(), value.clone());
                    }
                }
                let seconds = target
                    .get("autoResetSeconds")
                    .and_then(|v| v.as_u64())
                    .unwrap_or(30)
                    .clamp(3, 600);
                target.insert("autoResetSeconds".to_string(), json!(seconds));
                target.insert("arena_1v1".to_string(), json!(true));
            }
        }
        vault.lobby.arena = merged;
        vault.updated_at = Utc::now();
        lobby::write_arena_settings_file(&vault.lobby.arena);
        Ok(json!({
            "ok": true,
            "accountId": vault.account_id,
            "arena": vault.lobby.arena,
            "settingsFile": "ProjectR_Data/arena_1v1_settings.json",
        }))
    });
    respond_lobby(result)
}

async fn island_arena_get(
    Path(mnemonic): Path<String>,
    State(state): State<Arc<AppState>>,
) -> impl IntoResponse {
    match state.store.resolve_mnemonic(&mnemonic) {
        Ok(Some((_owner, slot))) => {
            let settings = lobby::arena_settings_for_island(&slot);
            (
                StatusCode::OK,
                Json(json!({
                    "ok": true,
                    "mnemonic": slot.island_code,
                    "title": slot.title,
                    "arena1v1": lobby::is_arena_island(&slot) || slot.settings_json.get("arena_1v1").is_some(),
                    "arena": settings,
                    "settingsFile": "ProjectR_Data/arena_1v1_settings.json",
                })),
            )
        }
        Ok(None) => api_error(StatusCode::NOT_FOUND, "Creative mnemonic not found in this vault"),
        Err(e) => api_error(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

async fn favorites_get(
    Path(account_id): Path<String>,
    State(state): State<Arc<AppState>>,
) -> impl IntoResponse {
    match lobby_vault(&state, &account_id) {
        Ok(vault) => (StatusCode::OK, Json(lobby::favorites_payload(&vault, &account_id))),
        Err(e) => e,
    }
}

async fn favorites_post(
    Path(account_id): Path<String>,
    State(state): State<Arc<AppState>>,
    Json(body): Json<serde_json::Value>,
) -> impl IntoResponse {
    let mnemonic = body
        .get("mnemonic")
        .or_else(|| body.get("linkCode"))
        .or_else(|| body.get("link_code"))
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let result = mutate_lobby(&state, &account_id, |vault| {
        let mut out = lobby::toggle_favorite(vault, &mnemonic)?;
        if let Some(map) = out.as_object_mut() {
            map.insert("ok".to_string(), json!(true));
            map.insert("accountId".to_string(), json!(account_id));
        }
        Ok(out)
    });
    respond_lobby(result)
}

async fn statsv2_get(
    Path(account_id): Path<String>,
    State(state): State<Arc<AppState>>,
) -> impl IntoResponse {
    match lobby_vault(&state, &account_id) {
        Ok(vault) => (StatusCode::OK, Json(lobby::statsv2_payload(&vault, &account_id))),
        Err(e) => e,
    }
}

async fn events_get(
    Path(account_id): Path<String>,
    State(state): State<Arc<AppState>>,
) -> impl IntoResponse {
    match lobby_vault(&state, &account_id) {
        Ok(vault) => {
            let compete = lobby::compete_payload(&vault, &account_id);
            let events = compete.get("events").cloned().unwrap_or(json!([]));
            (
                StatusCode::OK,
                Json(json!({
                    "accountId": account_id,
                    "player": {
                        "accountId": account_id,
                        "displayName": vault.display_name,
                        "accountLevel": vault.battle_pass_level,
                    },
                    "events": events,
                    "activeEvents": events,
                    "totalPoints": compete.get("totalPoints").cloned().unwrap_or(json!(0)),
                })),
            )
        }
        Err(e) => e,
    }
}

async fn leaderboards_get(
    Path(account_id): Path<String>,
    State(state): State<Arc<AppState>>,
) -> impl IntoResponse {
    match lobby_vault(&state, &account_id) {
        Ok(vault) => (StatusCode::OK, Json(lobby::leaderboards_payload(&vault, &account_id))),
        Err(e) => e,
    }
}

fn build_http_router(state: Arc<AppState>) -> Router {
    Router::new()
        .route("/api/project/accounts/:account_id/fngg-link", get(project_fngg_link_get))
        .route("/api/projectr/accounts/:account_id/fngg-link", get(project_fngg_link_get))
        .route(
            "/api/project/accounts/:account_id/connectors/raika",
            post(import_raika_http).layer(DefaultBodyLimit::max(RAIKA_IMPORT_BODY_LIMIT)),
        )
        .route(
            "/api/projectr/accounts/:account_id/connectors/raika",
            post(import_raika_http).layer(DefaultBodyLimit::max(RAIKA_IMPORT_BODY_LIMIT)),
        )
        .route(
            "/api/project/accounts/:account_id/connectors/fngg/import",
            post(import_fngg_http).layer(DefaultBodyLimit::max(RAIKA_IMPORT_BODY_LIMIT)),
        )
        .route(
            "/api/projectr/accounts/:account_id/connectors/fngg/import",
            post(import_fngg_http).layer(DefaultBodyLimit::max(RAIKA_IMPORT_BODY_LIMIT)),
        )
        .route(
            "/api/project/accounts/:account_id/connectors/fngg/export",
            get(project_fngg_export_get),
        )
        .route(
            "/api/projectr/accounts/:account_id/connectors/fngg/export",
            get(project_fngg_export_get),
        )
        .route(
            "/api/project/accounts/:account_id/locker-image",
            get(project_locker_image_get),
        )
        .route(
            "/api/projectr/accounts/:account_id/locker-image",
            get(project_locker_image_get),
        )
        .route(
            "/api/project/accounts/:account_id/import-raika",
            post(import_raika_http).layer(DefaultBodyLimit::max(RAIKA_IMPORT_BODY_LIMIT)),
        )
        .route(
            "/api/projectr/accounts/:account_id/import-raika",
            post(import_raika_http).layer(DefaultBodyLimit::max(RAIKA_IMPORT_BODY_LIMIT)),
        )
        .route("/api/projectr/raika/status", get(raika_status))
        .route("/health", get(health))
        .route("/fortnite/api/versioncheck", get(version_check))
        .route("/fortnite/api/v2/versioncheck/:platform", get(version_check))
        .route("/lightswitch/api/service/Fortnite/status", get(lightswitch_status))
        .route("/lightswitch/api/service/bulk/status", get(lightswitch_status))
        .route("/waitingroom/api/waitingroom", get(waitingroom_stub))
        .route("/datarouter/api/v1/public/data", post(datarouter_stub))
        .route("/account/api/oauth/token", post(oauth_token))
        .route("/account/api/oauth/verify", get(oauth_verify))
        .route("/account/api/oauth/sessions/kill", delete(oauth_kill_sessions))
        .route("/account/api/oauth/sessions/kill/:token", delete(oauth_kill_sessions))
        .route("/account/api/public/account", get(account_query))
        .route("/account/api/public/account/:account_id", get(account_info))
        .route("/account/api/public/account/:account_id/externalAuths", get(friends_list_empty))
        .route("/eulatracking/api/public/agreements/fn/account/:account_id", get(eula_stub))
        .route("/eulatracking/api/shared/agreements/fn", get(eula_stub))
        .route("/fortnite/api/game/v2/enabled_features", get(enabled_features_stub))
        .route("/fortnite/api/game/v2/tryPlayOnPlatform/account/:account_id", post(try_play_on_platform))
        .route("/fortnite/api/game/v2/grant_access/:account_id", post(grant_access_stub))
        .route("/fortnite/api/game/v2/privacy/account/:account_id", get(privacy_account))
        .route("/fortnite/api/receipts/v1/account/:account_id/receipts", get(account_receipts))
        .route("/socialban/api/public/v1/:account_id", get(socialban_account))
        .route("/fortnite/api/calendar/v1/timeline", get(calendar_timeline))
        .route("/content/api/pages/fortnite-game", get(content_pages))
        .route("/content/api/v2/launch/link", post(content_launch_link_body))
        .route("/content/api/v2/launch/link/:code", post(content_launch_link))
        .route("/content/api/v2/launch-data", get(content_launch_data))
        .route("/api/content/v2/launch/link", post(content_launch_link_body))
        .route("/api/content/v2/launch/link/:code", post(content_launch_link))
        .route("/api/content/v2/launch-data", get(content_launch_data))
        .route("/fortnite/api/cloudstorage/system", get(cloudstorage_system))
        .route("/fortnite/api/cloudstorage/system/config", get(cloudstorage_system_config))
        .route("/fortnite/api/cloudstorage/user/:account_id", get(cloudstorage_user))
        .route("/fortnite/api/storefront/v2/catalog", get(storefront_catalog))
        .route("/fortnite/api/storefront/v2/keychain", get(storefront_keychain))
        .route("/friends/api/public/friends/:account_id", get(friends_public_list))
        .route("/friends/api/public/blocklist/:account_id", get(friends_blocklist_public))
        .route("/friends/api/public/list/fortnite/:account_id/recentPlayers", get(friends_recent_public))
        .route("/friends/api/v1/:account_id/summary", get(friends_summary))
        .route("/friends/api/v1/:account_id/friends/:friend_id", post(friends_add).delete(friends_remove))
        .route("/friends/api/v1/:account_id/friends/:friend_id/accept", post(friends_accept))
        .route("/friends/api/v1/:account_id/block/:friend_id", post(friends_block).delete(friends_unblock))
        .route("/friends/api/v1/:account_id/settings", get(friends_settings).post(friends_settings))
        .route("/party/api/v1/Fortnite/user/:account_id", get(party_user_state))
        .route("/party/api/v1/Fortnite/parties", post(party_create))
        .route("/party/api/v1/Fortnite/parties/:party_id", get(party_get).patch(party_patch).delete(party_delete))
        .route("/party/api/v1/Fortnite/parties/:party_id/members/:account_id", post(party_member_join))
        .route("/party/api/v1/Fortnite/parties/:party_id/invites/:target_id", post(party_invite))
        .route("/rtc/v1/:deployment_id/room/:room_name", post(voice_room_token))
        .route("/fortnite/api/matchmaking/session/findPlayer/:account_id", get(matchmaking_find_player))
        .route("/fortnite/api/matchmaking/session/matchMakingRequest", post(matchmaking_request))
        .route("/fortnite/api/game/v2/matchmakingservice/ticket/player/:account_id", get(matchmaking_ticket))
        .route("/fortnite/api/matchmaking/session/:session_id", get(matchmaking_session_info))
        .route("/fortnite/api/matchmaking/session/:session_id/join", post(matchmaking_session_join))
        .route("/api/projectr/session/playlist", get(session_playlist_get).post(session_playlist_set))
        .route("/api/projectr/shop/rotate", post(rotate_shop_now))
        .route("/api/projectr/shop/snapshot", get(shop_snapshot_get))
        .route("/admin/shop/import-snapshot", post(import_shop_snapshot))
        .route("/api/projectr/admin/shop/import-snapshot", post(import_shop_snapshot))
        .route("/discovery/api/v2/discovery/surface", post(discovery_surface_v2))
        .route("/favorites/api/v1/:account_id/favorites", get(favorites_get).post(favorites_post))
        .route("/api/projectr/passes", get(passes_get))
        .route("/api/projectr/passes/:account_id", get(passes_get_account))
        .route("/api/projectr/passes/claim", post(passes_claim))
        .route("/api/projectr/passes/skip", post(passes_skip))
        .route("/api/projectr/passes/premium", post(passes_premium))
        .route("/api/projectr/spritedeck", get(spritedeck_get).post(spritedeck_post))
        .route("/api/projectr/spritedeck/:account_id", get(spritedeck_get_account))
        .route("/api/projectr/spritedeck/eliminations", post(spritedeck_eliminations))
        .route("/api/projectr/quests", get(quests_get))
        .route("/api/projectr/quests/claim", post(quests_claim))
        .route("/api/projectr/compete", get(compete_get))
        .route("/api/projectr/compete/:account_id", get(compete_get_account))
        .route("/api/projectr/compete/score", post(compete_score))
        .route("/api/projectr/career", get(career_get))
        .route("/api/projectr/career/:account_id", get(career_get_account))
        .route("/api/projectr/career/replay", post(career_replay))
        .route("/api/projectr/lobby", get(lobby_overview_get))
        .route("/api/projectr/lobby/:account_id", get(lobby_overview_account))
        .route("/api/projectr/ranked", get(ranked_get))
        .route("/api/projectr/ranked/progress", get(ranked_progress_get))
        .route("/api/projectr/ranked/settings", post(ranked_settings_post))
        .route("/api/projectr/ranked/progress/:account_id", get(ranked_progress_get_account))
        .route("/api/projectr/ranked/:account_id", get(ranked_get_account))
        .route("/api/projectr/lego/world", get(lego_get).post(lego_post))
        .route("/api/projectr/lego/world/:account_id", get(lego_get_account))
        .route("/api/projectr/festival", get(festival_get).post(festival_post))
        .route("/api/projectr/festival/:account_id", get(festival_get_account))
        .route("/api/projectr/arena/settings", get(arena_settings_get).post(arena_settings_post))
        .route("/api/projectr/arena/progress", get(legacy_arena_get))
        .route("/api/projectr/arena/progress/:account_id", get(legacy_arena_get_account))
        .route("/api/projectr/arena/hype", get(legacy_arena_get))
        .route("/api/projectr/arena/hype/:account_id", get(legacy_arena_get_account))
        .route("/api/v1/islands/:mnemonic/arena", get(island_arena_get))
        .route("/statsproxy/api/statsv2/account/:account_id", get(statsv2_get))
        .route("/events/api/v1/events/Fortnite/data/:account_id", get(events_get))
        .route("/fortnite/api/game/v2/leaderboards/:account_id", get(leaderboards_get))
        .route(
            "/fortnite/api/game/v2/profile/:account_id/client/:operation",
            post(mcp_client_command),
        )
        .route(
            "/api/locker/v4/:deployment_id/account/:account_id/items",
            get(locker_v4_get),
        )
        .route(
            "/api/locker/v4/:deployment_id/account/:account_id/loadouts/:loadout_id",
            put(locker_v4_put),
        )
        .route(
            "/fortnite/api/game/v2/creative/island/:account_id/:slot_id",
            get(creative_island_get).put(creative_island_put),
        )
        .route(
            "/fortnite/api/game/v2/creative/islands/:account_id",
            get(creative_islands_list),
        )
        .route("/links/api/fn/mnemonic/:mnemonic", get(creative_mnemonic_get))
        .route("/api/v1/discovery/surface/:account_id", get(discovery_surface).post(discovery_surface))
        .route("/api/projectr/friends", get(social_friends_get))
        .route("/api/projectr/social/profile/:account_id", get(social_profile_get))
        .route("/api/projectr/social/presence", get(social_presence_get))
        .route("/api/projectr/social/:action", post(social_action_post))
        .route("/api/v1/islands/:mnemonic/save", post(island_save_mnemonic))
        .route("/api/v1/islands/:mnemonic/publish", post(island_publish_mnemonic))
        .route("/api/v1/islands/:mnemonic/export", get(island_export_rv1map))
        .route("/api/v1/islands/import", post(island_import_rv1map))
        .route(
            "/api/v1/links/favorites/:account_id/check",
            get(creative_links_favorites),
        )
        .route("/api/projectr/match/reward", post(match_reward))
        .route("/internal/match/infinite-state", post(post_internal_infinite_state))
        .route("/api/projectr/infinite/state", get(infinite_state_get).post(infinite_state_set))
        .route("/api/projectr/gameplay/progress", post(gameplay_progress))
        .route("/api/projectr/voice/token", post(voice_token_simple))
        .route("/api/projectr/stw/missions", get(stw_missions))
        .route("/api/projectr/stw/claim", post(stw_claim_rewards))
        .route("/api/projectr/stw/claim_daily", post(stw_claim_rewards))
        .route("/api/projectr/stw/profile", get(projectr_stw_profile_get))
        .route("/api/projectr/stw/grant", post(projectr_stw_grant_post))
        .route("/api/projectr/stw/founder", post(projectr_stw_founder_post))
        .route("/api/projectr/stw/pickaxes", post(projectr_stw_pickaxes_post))
        .route("/api/projectr/stw/banners", post(projectr_stw_banners_post))
        .route("/api/projectr/stw/autosquad", post(projectr_stw_autosquad_post))
        .route("/api/projectr/stw/backpack/spawn", post(projectr_stw_backpack_spawn_post))
        .route("/api/projectr/stw/outpost", post(stw_outpost_save))
        .route("/api/projectr/stw/outpost/:account_id", get(stw_outpost_get))
        .route(
            "/fortnite/api/game/v2/profile/:account_id/dedicated_server/GrantStwExclusiveBundle",
            post(dedicated_server_grant_stw_exclusive_bundle),
        )
        .route("/api/projectr/stw/exclusives", get(projectr_stw_exclusives_list))
        .route("/api/projectr/stw/exclusives/inspect/:item_id", get(projectr_stw_exclusives_inspect))
        .route("/api/projectr/stw/exclusives/grant", post(projectr_stw_exclusives_grant))
        .route("/api/projectr/stw/max_sandbox", post(projectr_stw_max_sandbox))
        .route("/api/projectr/stw/max-inventory", post(projectr_stw_max_inventory))
        .route("/api/projectr/stw/reset-inventory", post(projectr_stw_reset_inventory))
        .route("/api/projectr/stw/drop-pack", post(projectr_stw_drop_pack))
        .route("/api/projectr/stw/summary-card/:account_id", get(projectr_stw_summary_card_png))
        .route("/api/assets/stw/:category/:template_id", get(asset_stw_png_get))
        .route("/api/projectr/locker/equip", post(projectr_locker_equip))
        .route(
            "/api/projectr/portal/sync",
            get(get_portal_sync).post(post_portal_sync),
        )
        .route("/api/projectr/locker/grant_all_clean", post(projectr_locker_grant_all_clean))
        .route("/api/projectr/locker/convert_hero", post(projectr_locker_convert_hero))
        .route(
            "/api/projectr/locker/presets",
            get(projectr_locker_presets_list).post(projectr_locker_presets_action),
        )
        .route("/api/assets/png/:category/:template_id", get(asset_png_get))
        .route("/api/assets/sync", post(asset_sync_post))
        .route("/api/assets/search", get(asset_search_get))
        .route("/api/assets/manifest/:template_id", get(asset_manifest_get))
        .route("/api/projectr/seasons", get(list_supported_seasons))
        .route("/api/projectr/eras", get(list_era_capabilities))
        .route("/api/projectr/platforms", get(list_supported_platforms))
        .route("/api/projectr/shield/telemetry", post(shield_post_telemetry))
        .route("/api/projectr/shield/status", get(shield_status))
        .route("/api/admin/aes", get(admin_aes_get))
        .route("/api/admin/aes/reload", post(admin_aes_reload))
        .route("/api/dataminer/diff", get(dataminer_diff_handler))
        .route("/api/dataminer/baseline/commit", post(dataminer_baseline_commit))
        .route("/api/dataminer/events/discovered", get(dataminer_events_get))
        .route("/api/dataminer/events/trigger", post(dataminer_events_trigger))
        .route("/api/lobby-bots", get(lobby_bots_snapshot))
        .route("/api/lobby-bots/catalog", get(lobby_bots_catalog))
        .route(
            "/api/lobby-bots/presets",
            get(lobby_bots_presets_list).post(lobby_bots_presets_save),
        )
        .route("/api/lobby-bots/vault", get(lobby_bots_vault_list))
        .route("/api/lobby-bots/vault/link", post(lobby_bots_vault_link))
        .route("/api/lobby-bots/vault/:id", delete(lobby_bots_vault_delete))
        .route("/api/lobby-bots/spawn", post(lobby_bots_spawn))
        .route("/api/lobby-bots/:id", delete(lobby_bots_delete))
        .route("/api/lobby-bots/:id/stop", post(lobby_bots_stop))
        .route("/api/lobby-bots/:id/resume", post(lobby_bots_resume))
        .route("/api/lobby-bots/:id/cosmetics", patch(lobby_bots_patch_cosmetics))
        .route("/api/lobby-bots/:id/settings", patch(lobby_bots_patch_settings))
        .route("/api/lobby-bots/:id/party/action", post(lobby_bots_party_action))
        .route("/api/lobby-bots/:id/events", post(lobby_bots_event))
        .route("/api/lobby-bots/:id/chat", post(lobby_bots_chat))
        .route("/ws/lobby-bots", get(ws_lobby_bots))
        .layer(CorsLayer::permissive())
        .with_state(state)
}

fn build_admin_router(state: Arc<AppState>) -> Router {
    Router::new()
        .route("/api/project/accounts/:account_id/fngg-link", get(project_fngg_link_get))
        .route("/api/projectr/accounts/:account_id/fngg-link", get(project_fngg_link_get))
        .route(
            "/api/project/accounts/:account_id/connectors/raika",
            post(import_raika_admin).layer(DefaultBodyLimit::max(RAIKA_IMPORT_BODY_LIMIT)),
        )
        .route(
            "/api/projectr/accounts/:account_id/connectors/raika",
            post(import_raika_admin).layer(DefaultBodyLimit::max(RAIKA_IMPORT_BODY_LIMIT)),
        )
        .route(
            "/api/project/accounts/:account_id/connectors/fngg/import",
            post(import_fngg_admin).layer(DefaultBodyLimit::max(RAIKA_IMPORT_BODY_LIMIT)),
        )
        .route(
            "/api/projectr/accounts/:account_id/connectors/fngg/import",
            post(import_fngg_admin).layer(DefaultBodyLimit::max(RAIKA_IMPORT_BODY_LIMIT)),
        )
        .route(
            "/api/project/accounts/:account_id/connectors/fngg/export",
            get(project_fngg_export_get),
        )
        .route(
            "/api/projectr/accounts/:account_id/connectors/fngg/export",
            get(project_fngg_export_get),
        )
        .route(
            "/api/project/accounts/:account_id/locker-image",
            get(project_locker_image_get),
        )
        .route(
            "/api/projectr/accounts/:account_id/locker-image",
            get(project_locker_image_get),
        )
        .route(
            "/api/project/accounts/:account_id/import-raika",
            post(import_raika_admin).layer(DefaultBodyLimit::max(RAIKA_IMPORT_BODY_LIMIT)),
        )
        .route(
            "/api/projectr/accounts/:account_id/import-raika",
            post(import_raika_admin).layer(DefaultBodyLimit::max(RAIKA_IMPORT_BODY_LIMIT)),
        )
        .route("/api/projectr/raika/status", get(admin_raika_status))
        .route("/health", get(health))
        .route("/api/projectr/seasons", get(list_supported_seasons))
        .route("/api/projectr/eras", get(list_era_capabilities))
        .route("/api/projectr/platforms", get(list_supported_platforms))
        .route("/api/projectr/admin/season", post(admin_set_season))
        .route("/api/projectr/admin/shop/lockout", post(admin_shop_lockout))
        .route("/api/projectr/admin/import_legacy", post(admin_import_legacy))
        .route("/api/projectr/admin/sync-locker", post(admin_sync_locker))
        .route("/api/projectr/servers/pool", get(server_pool_list).post(server_pool_allocate))
        .route("/api/projectr/servers/pool/:match_id/reclaim", post(server_pool_reclaim))
        .route(
            "/api/projectr/launcher/remote",
            get(get_launcher_remote).post(post_launcher_remote),
        )
        .route("/api/projectr/admin/locker", post(admin_locker_command))
        .route("/api/projectr/admin/locker/:action", post(admin_locker_named_action))
        .route("/api/projectr/admin/mode", post(admin_toggle_progression))
        .route("/api/projectr/admin/vault", get(admin_vault_snapshot))
        .route(
            "/api/projectr/portal/sync",
            get(get_portal_sync).post(post_portal_sync),
        )
        .route("/api/projectr/shop/rotate", post(rotate_shop_now))
        .route("/api/projectr/shop/snapshot", get(shop_snapshot_get))
        .route("/admin/shop/import-snapshot", post(import_shop_snapshot))
        .route("/api/projectr/admin/shop/import-snapshot", post(import_shop_snapshot))
        .route("/discovery/api/v2/discovery/surface", post(discovery_surface_v2))
        .route("/favorites/api/v1/:account_id/favorites", get(favorites_get).post(favorites_post))
        .route("/api/projectr/passes", get(passes_get))
        .route("/api/projectr/passes/:account_id", get(passes_get_account))
        .route("/api/projectr/passes/claim", post(passes_claim))
        .route("/api/projectr/passes/skip", post(passes_skip))
        .route("/api/projectr/passes/premium", post(passes_premium))
        .route("/api/projectr/spritedeck", get(spritedeck_get).post(spritedeck_post))
        .route("/api/projectr/spritedeck/:account_id", get(spritedeck_get_account))
        .route("/api/projectr/spritedeck/eliminations", post(spritedeck_eliminations))
        .route("/api/projectr/quests", get(quests_get))
        .route("/api/projectr/quests/claim", post(quests_claim))
        .route("/api/projectr/compete", get(compete_get))
        .route("/api/projectr/compete/:account_id", get(compete_get_account))
        .route("/api/projectr/compete/score", post(compete_score))
        .route("/api/projectr/career", get(career_get))
        .route("/api/projectr/career/:account_id", get(career_get_account))
        .route("/api/projectr/career/replay", post(career_replay))
        .route("/api/projectr/lobby", get(lobby_overview_get))
        .route("/api/projectr/lobby/:account_id", get(lobby_overview_account))
        .route("/api/projectr/ranked", get(ranked_get))
        .route("/api/projectr/ranked/progress", get(ranked_progress_get))
        .route("/api/projectr/ranked/settings", post(ranked_settings_post))
        .route("/api/projectr/ranked/progress/:account_id", get(ranked_progress_get_account))
        .route("/api/projectr/ranked/:account_id", get(ranked_get_account))
        .route("/api/projectr/lego/world", get(lego_get).post(lego_post))
        .route("/api/projectr/lego/world/:account_id", get(lego_get_account))
        .route("/api/projectr/festival", get(festival_get).post(festival_post))
        .route("/api/projectr/festival/:account_id", get(festival_get_account))
        .route("/api/projectr/arena/settings", get(arena_settings_get).post(arena_settings_post))
        .route("/api/projectr/arena/progress", get(legacy_arena_get))
        .route("/api/projectr/arena/progress/:account_id", get(legacy_arena_get_account))
        .route("/api/projectr/arena/hype", get(legacy_arena_get))
        .route("/api/projectr/arena/hype/:account_id", get(legacy_arena_get_account))
        .route("/api/v1/islands/:mnemonic/arena", get(island_arena_get))
        .route("/statsproxy/api/statsv2/account/:account_id", get(statsv2_get))
        .route("/events/api/v1/events/Fortnite/data/:account_id", get(events_get))
        .route("/fortnite/api/game/v2/leaderboards/:account_id", get(leaderboards_get))
        .route("/api/projectr/match/reward", post(match_reward))
        .route("/internal/match/infinite-state", post(post_internal_infinite_state))
        .route("/api/projectr/infinite/state", get(infinite_state_get).post(infinite_state_set))
        .route("/api/projectr/gameplay/progress", post(gameplay_progress))
        .route("/api/projectr/stw/outpost", post(stw_outpost_save))
        .route("/api/projectr/stw/grant", post(projectr_stw_grant_post))
        .route("/api/projectr/stw/founder", post(projectr_stw_founder_post))
        .route("/api/projectr/stw/exclusives/grant", post(projectr_stw_exclusives_grant))
        .route("/api/projectr/stw/max_sandbox", post(projectr_stw_max_sandbox))
        .route("/api/projectr/stw/max-inventory", post(projectr_stw_max_inventory))
        .route("/api/projectr/stw/reset-inventory", post(projectr_stw_reset_inventory))
        .route("/api/projectr/stw/drop-pack", post(projectr_stw_drop_pack))
        .route("/api/projectr/stw/summary-card/:account_id", get(projectr_stw_summary_card_png))
        .route(
            "/fortnite/api/game/v2/profile/:account_id/dedicated_server/GrantStwExclusiveBundle",
            post(dedicated_server_grant_stw_exclusive_bundle),
        )
        .route("/api/projectr/locker/grant_all_clean", post(projectr_locker_grant_all_clean))
        .route("/api/assets/sync", post(asset_sync_post))
        .route("/api/projectr/shield/telemetry", post(shield_post_telemetry))
        .route("/api/projectr/shield/status", get(shield_status))
        .route("/api/v1/admin/islands/health", get(admin_islands_health))
        .route("/api/v1/admin/islands/rescan", post(admin_rescan_islands))
        .route("/api/admin/aes", get(admin_aes_get))
        .route("/api/admin/aes/reload", post(admin_aes_reload))
        .route("/api/dataminer/diff", get(dataminer_diff_handler))
        .route("/api/dataminer/baseline/commit", post(dataminer_baseline_commit))
        .route("/api/dataminer/events/discovered", get(dataminer_events_get))
        .route("/api/dataminer/events/trigger", post(dataminer_events_trigger))
        .route("/api/lobby-bots", get(lobby_bots_snapshot))
        .route("/api/lobby-bots/catalog", get(lobby_bots_catalog))
        .route(
            "/api/lobby-bots/presets",
            get(lobby_bots_presets_list).post(lobby_bots_presets_save),
        )
        .route("/api/lobby-bots/vault", get(lobby_bots_vault_list))
        .route("/api/lobby-bots/vault/link", post(lobby_bots_vault_link))
        .route("/api/lobby-bots/vault/:id", delete(lobby_bots_vault_delete))
        .route("/api/lobby-bots/spawn", post(lobby_bots_spawn))
        .route("/api/lobby-bots/:id", delete(lobby_bots_delete))
        .route("/api/lobby-bots/:id/stop", post(lobby_bots_stop))
        .route("/api/lobby-bots/:id/resume", post(lobby_bots_resume))
        .route("/api/lobby-bots/:id/cosmetics", patch(lobby_bots_patch_cosmetics))
        .route("/api/lobby-bots/:id/settings", patch(lobby_bots_patch_settings))
        .route("/api/lobby-bots/:id/party/action", post(lobby_bots_party_action))
        .route("/api/lobby-bots/:id/events", post(lobby_bots_event))
        .route("/api/lobby-bots/:id/chat", post(lobby_bots_chat))
        .route("/ws/lobby-bots", get(ws_lobby_bots))
        .layer(CorsLayer::permissive())
        .with_state(state)
}

#[tokio::main]
async fn main() {
    if std::env::args().any(|a| a == "--version") {
        println!("ProjectR-Backend {}", env!("CARGO_PKG_VERSION"));
        return;
    }
    if std::env::args().any(|a| a == "--help" || a == "-h") {
        println!("Usage: ProjectR-Backend [--version] [--help]");
        return;
    }
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| "info".into()),
        )
        .init();

    let config = ProjectRConfig::load_or_default(StdPath::new("ProjectR.toml"));
    let store = match VaultStore::open(&config) {
        Ok(s) => s,
        Err(e) => {
            error!("[ProjectR-Backend] Failed to initialize VaultStore: {e}");
            std::process::exit(1);
        }
    };

    let (xmpp_tx, _) = broadcast::channel::<String>(64);
    let initial_launcher_state = LauncherRemoteState {
        pending_action: None,
        build_version: config.project.build_version.clone(),
        playlist_id: "Playlist_DefaultSolo".to_string(),
        bot_count: 99,
        inject_gameserver: true,
        session_active: false,
        build_folder: None,
        pak_source_path: None,
        last_requested_by: None,
        updated_at: Utc::now(),
    };
    let asset_resolver = Arc::new(services::asset_resolver::AssetResolverService::new(store.clone()));
    let lobby_bots_db = StdPath::new("ProjectR_Data").join("lobby_bots.sqlite");
    let (bot_chat_tx, mut bot_chat_rx) = tokio::sync::mpsc::unbounded_channel::<xmpp::XmppChatLine>();
    let lobby_bots = match lobby_bot::LobbyBotManager::open(
        &lobby_bots_db,
        Some(asset_resolver.clone()),
        Some(xmpp_tx.clone()),
    ) {
        Ok(manager) => manager,
        Err(e) => {
            error!("[ProjectR-Backend] Failed to open lobby bot database: {e}");
            std::process::exit(1);
        }
    };
    lobby_bots.resume_workers();
    let social = Arc::new(RwLock::new(friends::SocialHub::load(&store)));
    let raika_http = connectors::raika::build_raika_http_client();
    let raika = Arc::new(connectors::raika::RaikaApiClient::new(
        config.clone(),
        raika_http,
    ));
    let state = Arc::new(AppState {
        active_build_version: Arc::new(RwLock::new(config.project.build_version.clone())),
        remote_launcher: Arc::new(RwLock::new(initial_launcher_state)),
        target_device: Arc::new(RwLock::new(config.platform.target_device)),
        lan_host_ip: Arc::new(RwLock::new(config.platform.lan_host_ip.clone())),
        config: config.clone(),
        store,
        xmpp_tx: xmpp_tx.clone(),
        xmpp_access_tokens: Arc::new(RwLock::new(HashMap::new())),
        parties: Arc::new(RwLock::new(HashMap::new())),
        server_pool: Arc::new(RwLock::new(HashMap::new())),
        dataminer: Arc::new(dataminer::DataminerEngine::new("ProjectR_Data", "config")),
        asset_resolver,
        fngg: Arc::new(connectors::fngg::FnggService::new()),
        lobby_bots,
        social: social.clone(),
        raika,
        locker_renderer: Arc::new(services::locker_renderer::LockerRenderService::new()),
    });

    // Local XMPP party chat / whisper commands -> lobby bot manager.
    let chat_state = state.clone();
    tokio::spawn(async move {
        while let Some(line) = bot_chat_rx.recv().await {
            if let Some(reply) = chat_state.lobby_bots.handle_chat_line(&line.from, &line.body) {
                let stanza = xmpp::build_chat_stanza(&line.from, "party-service@projectr.local", &reply);
                chat_state.lobby_bots.send_xmpp(&stanza);
            }
        }
    });

    let http_addr = config.http_bind_addr();
    let xmpp_addr = config.xmpp_bind_addr();
    let allow_private_lan =
        (config.platform.lan_bridge_enabled || config.platform.target_device.requires_lan_bridge())
            && is_private_lan_ipv4(&config.platform.lan_host_ip);
    // Admin API remains strictly loopback-bound even when console/mobile LAN bridge is enabled.
    let admin_addr = config.admin_addr();

    let http_app = build_http_router(state.clone());
    let admin_app = build_admin_router(state.clone());

    let http_listener = tokio::net::TcpListener::bind(&http_addr)
        .await
        .expect("bind HTTP/EOS socket");
    let admin_listener = tokio::net::TcpListener::bind(&admin_addr)
        .await
        .expect("bind Admin API 127.0.0.1:3553");

    info!(
        "[ProjectR-Backend] HTTP/EOS listening on http://{} (target={})",
        http_addr,
        config.platform.target_device.id()
    );
    info!(
        "[ProjectR-Backend] Admin API listening on http://{}",
        admin_addr
    );

    tokio::select! {
        res = axum::serve(http_listener, http_app) => {
            if let Err(e) = res { error!("[ProjectR-Backend] HTTP server exited: {e}"); }
        }
        res = axum::serve(admin_listener, admin_app) => {
            if let Err(e) = res { error!("[ProjectR-Backend] Admin API exited: {e}"); }
        }
        res = xmpp::run_xmpp_server(
            xmpp_addr,
            xmpp_tx,
            allow_private_lan,
            state.xmpp_access_tokens.clone(),
            bot_chat_tx,
            social,
        ) => {
            if let Err(e) = res { error!("[ProjectR-Backend] XMPP server exited: {e}"); }
        }
    }
}

#[cfg(test)]
mod raika_route_tests {
    use super::*;

    fn test_http_client() -> reqwest::Client {
        reqwest::Client::builder()
            .timeout(std::time::Duration::from_secs(10))
            .build()
            .unwrap()
    }

    #[tokio::test]
    async fn import_raika_http_enforces_owner_auth_caps_payload_and_pushes_xmpp() {
        let mut cfg = ProjectRConfig::default();
        cfg.project.progression_mode = ProgressionMode::Progression;
        cfg.raika_api_key = None;
        cfg.raika_base_url = "http://127.0.0.1:1".to_string();
        let temp_dir = std::env::temp_dir().join(format!(
            "projectr-raika-route-test-{}",
            Uuid::new_v4()
        ));
        cfg.storage.database_dir = temp_dir.display().to_string();
        cfg.storage.database_file = temp_dir.join("offline_vault.redb").display().to_string();
        let store = VaultStore::open(&cfg).unwrap();
        let (xmpp_tx, mut xmpp_rx) = broadcast::channel::<String>(32);
        let asset_resolver = Arc::new(services::asset_resolver::AssetResolverService::new(store.clone()));
        let lobby_bots_db = temp_dir.join("lobby_bots.sqlite");
        let lobby_bots = lobby_bot::LobbyBotManager::open(
            &lobby_bots_db,
            Some(asset_resolver.clone()),
            Some(xmpp_tx.clone()),
        )
        .unwrap();
        let raika = Arc::new(connectors::raika::RaikaApiClient::new(
            cfg.clone(),
            connectors::raika::build_raika_http_client(),
        ));
        let initial_launcher_state = LauncherRemoteState {
            pending_action: None,
            build_version: cfg.project.build_version.clone(),
            playlist_id: "Playlist_DefaultSolo".to_string(),
            bot_count: 99,
            inject_gameserver: true,
            session_active: false,
            build_folder: None,
            pak_source_path: None,
            last_requested_by: None,
            updated_at: Utc::now(),
        };
        let state = Arc::new(AppState {
            config: cfg.clone(),
            store: store.clone(),
            xmpp_tx: xmpp_tx.clone(),
            xmpp_access_tokens: Arc::new(RwLock::new(HashMap::new())),
            parties: Arc::new(RwLock::new(HashMap::new())),
            server_pool: Arc::new(RwLock::new(HashMap::new())),
            active_build_version: Arc::new(RwLock::new(cfg.project.build_version.clone())),
            remote_launcher: Arc::new(RwLock::new(initial_launcher_state)),
            target_device: Arc::new(RwLock::new(cfg.platform.target_device)),
            lan_host_ip: Arc::new(RwLock::new(cfg.platform.lan_host_ip.clone())),
            dataminer: Arc::new(dataminer::DataminerEngine::new(
                temp_dir.join("data"),
                temp_dir.join("config"),
            )),
            asset_resolver,
            fngg: Arc::new(connectors::fngg::FnggService::new()),
            lobby_bots,
            social: Arc::new(RwLock::new(friends::SocialHub::load(&store))),
            raika,
            locker_renderer: Arc::new(services::locker_renderer::LockerRenderService::new()),
        });

        let (token_a, _, _) = issue_access_token(&state, "AcctA").unwrap();
        let app = build_http_router(state.clone());
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let server = tokio::spawn(async move {
            let _ = axum::serve(listener, app).await;
        });
        let client = test_http_client();
        let url_a = format!("http://{addr}/api/project/accounts/AcctA/import-raika");
        let url_b = format!("http://{addr}/api/project/accounts/AcctB/import-raika");
        let raw_body = json!({
            "source": {"type": "raw_json", "payload": {
                "data": {"locker": {"outfits": ["CID_Route_Test_Outfit"]}}
            }},
            "overwrite": false,
            "target_build": "14.60",
            "grant_variants": false
        });
        let mixed_body = json!({
            "source": {"type": "raw_json", "payload": {
                "items": ["CID_Route_Test_Outfit", "Shoes_Route_Test_Kicks"]
            }},
            "overwrite": false,
            "target_build": "14.60",
            "grant_variants": false
        });

        // No bearer token -> 401.
        let resp = client.post(&url_a).json(&raw_body).send().await.unwrap();
        assert_eq!(resp.status(), StatusCode::UNAUTHORIZED.as_u16());
        // Token for AcctA cannot import into AcctB -> 403.
        let resp = client
            .post(&url_b)
            .bearer_auth(&token_a)
            .json(&raw_body)
            .send()
            .await
            .unwrap();
        assert_eq!(resp.status(), StatusCode::FORBIDDEN.as_u16());

        // Linked account imports successfully; Kicks are skipped for 14.60.
        let resp = client
            .post(&url_a)
            .bearer_auth(&token_a)
            .json(&mixed_body)
            .send()
            .await
            .unwrap();
        assert_eq!(resp.status(), StatusCode::OK.as_u16());
        let body: serde_json::Value = resp.json().await.unwrap();
        assert_eq!(body["account_id"], "AcctA");
        assert_eq!(body["source_used"], "raw_json");
        assert_eq!(body["imported_count"], 1);
        assert_eq!(body["skipped_incompatible_count"], 1);
        assert_eq!(body["duplicate_count"], 0);
        let first_revision = body["profile_revision"].as_i64().unwrap();
        assert!(first_revision >= 1);
        assert_eq!(body["category_breakdown"]["AthenaCharacter"], 1);
        let imported_athena = &store.get_account("AcctA").unwrap().profiles["athena"];
        assert!(imported_athena
            .items
            .values()
            .any(|item| item.template_id == "AthenaCharacter:CID_Route_Test_Outfit"));
        assert!(!imported_athena
            .items
            .values()
            .any(|item| item.template_id.starts_with("AthenaShoe:")));
        assert!(imported_athena
            .items
            .contains_key("CosmeticLocker:cosmeticlocker_athena"));
        let stanza = xmpp_rx.try_recv().expect("XMPP profile-updated stanza");
        assert!(stanza.contains("com.epicgames.mcp.profileUpdated"));
        assert!(stanza.contains("AcctA@projectr.local"));

        // Second merge of same payload skips the duplicate.
        let resp = client
            .post(&url_a)
            .bearer_auth(&token_a)
            .json(&raw_body)
            .send()
            .await
            .unwrap();
        assert_eq!(resp.status(), StatusCode::OK.as_u16());
        let body2: serde_json::Value = resp.json().await.unwrap();
        assert_eq!(body2["imported_count"], 0);
        assert_eq!(body2["duplicate_count"], 1);
        assert_eq!(body2["profile_revision"].as_i64().unwrap(), first_revision);

        // ApiLookup without RAIKA_API_KEY returns 503 with the exact message.
        let lookup_body = json!({
            "source": {"type": "api_lookup", "query": "some-account"},
            "overwrite": false,
            "target_build": "14.60",
            "grant_variants": true
        });
        let resp = client
            .post(&url_a)
            .bearer_auth(&token_a)
            .json(&lookup_body)
            .send()
            .await
            .unwrap();
        assert_eq!(resp.status(), StatusCode::SERVICE_UNAVAILABLE.as_u16());
        let err_body: serde_json::Value = resp.json().await.unwrap();
        assert_eq!(
            err_body["error"],
            "RAIKA_API_KEY is not configured on this server"
        );

        // RawJson payload over 10 MB returns 413.
        let huge_body = json!({
            "source": {"type": "raw_json", "payload": {
                "blob": "x".repeat(RAIKA_MAX_RAW_JSON_BYTES + 16)
            }},
            "overwrite": false,
            "target_build": "14.60",
            "grant_variants": false
        });
        let resp = client
            .post(&url_a)
            .bearer_auth(&token_a)
            .json(&huge_body)
            .send()
            .await
            .unwrap();
        assert_eq!(resp.status(), StatusCode::PAYLOAD_TOO_LARGE.as_u16());

        server.abort();
        drop(state);
        drop(store);
        let _ = std::fs::remove_dir_all(&temp_dir);
    }
}

#[cfg(test)]
mod connector_route_tests {
    use super::*;

    #[tokio::test]
    async fn fngg_import_export_and_native_locker_image_routes_work() {
        let mut cfg = ProjectRConfig::default();
        cfg.project.progression_mode = ProgressionMode::Progression;
        cfg.raika_api_key = None;
        cfg.raika_base_url = "http://127.0.0.1:1".to_string();
        let temp_dir = std::env::temp_dir().join(format!(
            "projectr-connector-route-test-{}",
            Uuid::new_v4()
        ));
        cfg.storage.database_dir = temp_dir.display().to_string();
        cfg.storage.database_file = temp_dir.join("offline_vault.redb").display().to_string();
        let store = VaultStore::open(&cfg).unwrap();
        let (xmpp_tx, _xmpp_rx) = broadcast::channel::<String>(32);
        let asset_resolver = Arc::new(services::asset_resolver::AssetResolverService::new(store.clone()));
        let lobby_bots_db = temp_dir.join("lobby_bots.sqlite");
        let lobby_bots = lobby_bot::LobbyBotManager::open(
            &lobby_bots_db,
            Some(asset_resolver.clone()),
            Some(xmpp_tx.clone()),
        )
        .unwrap();
        let raika = Arc::new(connectors::raika::RaikaApiClient::new(
            cfg.clone(),
            connectors::raika::build_raika_http_client(),
        ));
        let initial_launcher_state = LauncherRemoteState {
            pending_action: None,
            build_version: cfg.project.build_version.clone(),
            playlist_id: "Playlist_DefaultSolo".to_string(),
            bot_count: 0,
            inject_gameserver: true,
            session_active: false,
            build_folder: None,
            pak_source_path: None,
            last_requested_by: None,
            updated_at: Utc::now(),
        };
        let state = Arc::new(AppState {
            config: cfg.clone(),
            store: store.clone(),
            xmpp_tx: xmpp_tx.clone(),
            xmpp_access_tokens: Arc::new(RwLock::new(HashMap::new())),
            parties: Arc::new(RwLock::new(HashMap::new())),
            server_pool: Arc::new(RwLock::new(HashMap::new())),
            active_build_version: Arc::new(RwLock::new(cfg.project.build_version.clone())),
            remote_launcher: Arc::new(RwLock::new(initial_launcher_state)),
            target_device: Arc::new(RwLock::new(cfg.platform.target_device)),
            lan_host_ip: Arc::new(RwLock::new(cfg.platform.lan_host_ip.clone())),
            dataminer: Arc::new(dataminer::DataminerEngine::new(
                temp_dir.join("data"),
                temp_dir.join("config"),
            )),
            asset_resolver,
            fngg: Arc::new(connectors::fngg::FnggService::with_cache_path(
                temp_dir.join("fngg_items.json"),
            )),
            lobby_bots,
            social: Arc::new(RwLock::new(friends::SocialHub::load(&store))),
            raika,
            locker_renderer: Arc::new(services::locker_renderer::LockerRenderService::with_options(
                temp_dir.join("icons"),
                false,
            )),
        });

        let (token_a, _, _) = issue_access_token(&state, "AcctA").unwrap();
        let app = build_http_router(state.clone());
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let server = tokio::spawn(async move {
            let _ = axum::serve(listener, app).await;
        });
        let client = reqwest::Client::builder()
            .timeout(std::time::Duration::from_secs(15))
            .build()
            .unwrap();

        let import_url = format!("http://{addr}/api/project/accounts/AcctA/connectors/fngg/import");
        let export_url = format!("http://{addr}/api/project/accounts/AcctA/connectors/fngg/export");
        let image_url = format!(
            "http://{addr}/api/project/accounts/AcctA/locker-image?category=skins&sort_by=rarity_desc&show_names=1"
        );
        let import_body = json!({
            "source": {
                "type": "cosmetic_ids",
                "ids": ["CID_028_Athena_Commando_F", "Shoes_AtlasBrightAttire"]
            },
            "overwrite": false,
            "target_build": "14.60",
            "grant_variants": false
        });

        // Owner auth is enforced on the connector import route.
        let resp = client.post(&import_url).json(&import_body).send().await.unwrap();
        assert_eq!(resp.status(), StatusCode::UNAUTHORIZED.as_u16());

        let resp = client
            .post(&import_url)
            .bearer_auth(&token_a)
            .json(&import_body)
            .send()
            .await
            .unwrap();
        assert_eq!(resp.status(), StatusCode::OK.as_u16());
        let imported: serde_json::Value = resp.json().await.unwrap();
        assert_eq!(imported["account_id"], "AcctA");
        assert_eq!(imported["source_used"], "cosmetic_ids");
        assert_eq!(imported["imported_count"], 1);
        assert_eq!(imported["skipped_incompatible_count"], 1);

        let resp = client
            .get(&export_url)
            .bearer_auth(&token_a)
            .send()
            .await
            .unwrap();
        assert_eq!(resp.status(), StatusCode::OK.as_u16());
        let exported: serde_json::Value = resp.json().await.unwrap();
        assert_eq!(exported["account_id"], "AcctA");
        assert!(exported["fngg_ids"]
            .as_array()
            .unwrap()
            .iter()
            .any(|v| v.as_str() == Some("899")));
        assert!(exported["shareable_json"]["url"]
            .as_str()
            .unwrap_or("")
            .starts_with("https://fortnite.gg/my-locker?items="));

        // Native locker PNG route returns image/png + no-store, sourced only from athena/common_core.
        let resp = client.get(&image_url).send().await.unwrap();
        assert_eq!(resp.status(), StatusCode::OK.as_u16());
        assert!(resp
            .headers()
            .get(reqwest::header::CONTENT_TYPE)
            .and_then(|v| v.to_str().ok())
            .unwrap_or("")
            .starts_with("image/png"));
        assert_eq!(
            resp.headers()
                .get(reqwest::header::CACHE_CONTROL)
                .and_then(|v| v.to_str().ok()),
            Some("no-store")
        );
        let bytes = resp.bytes().await.unwrap();
        assert!(bytes.starts_with(&[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A]));
        let decoded = image::load_from_memory(&bytes).unwrap();
        assert_eq!(decoded.width(), 1186);

        server.abort();
        drop(state);
        drop(store);
        let _ = std::fs::remove_dir_all(&temp_dir);
    }
}
