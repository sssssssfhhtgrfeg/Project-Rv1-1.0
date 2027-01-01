use axum::http::{header, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::Json;
use project_r_shared::ProjectRConfig;
use serde_json::{json, Value};
use std::time::Duration;

/// Raika Checker API client. Only the backend constructs and uses this client;
/// the API key must never be logged or returned to callers.
#[derive(Clone)]
pub struct RaikaApiClient {
    config: ProjectRConfig,
    http: reqwest::Client,
}

#[derive(Debug)]
pub struct RaikaClientError {
    pub status: StatusCode,
    pub code: &'static str,
    pub message: String,
    pub retry_after: Option<String>,
}

impl RaikaClientError {
    fn new(status: StatusCode, code: &'static str, message: impl Into<String>) -> Self {
        Self {
            status,
            code,
            message: message.into(),
            retry_after: None,
        }
    }

    pub fn into_response(self) -> Response {
        let mut response = (
            self.status,
            Json(json!({
                "ok": false,
                "error": self.message,
                "code": self.code,
                "retry_after": self.retry_after,
            })),
        )
            .into_response();
        if let Some(retry_after) = self.retry_after {
            if let Ok(value) = header::HeaderValue::from_str(&retry_after) {
                response.headers_mut().insert(header::RETRY_AFTER, value);
            }
        }
        response
    }
}

#[derive(Debug)]
pub enum RaikaLookupOutcome {
    /// A payload that contains cosmetics (completed check result or inline data).
    Import(Value),
    /// Raika requires Epic OAuth authorization for this one-time check.
    PendingAuth {
        check_id: String,
        auth_url: Option<String>,
        auth_expires_at: Option<String>,
        status: String,
    },
}

impl RaikaApiClient {
    pub fn new(config: ProjectRConfig, http: reqwest::Client) -> Self {
        Self { config, http }
    }

    pub fn api_key(&self) -> Option<String> {
        self.config
            .raika_api_key
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string)
    }

    pub fn is_configured(&self) -> bool {
        self.api_key().is_some()
    }

    /// Official Raika API host from https://api.raika.gg/docs.
    pub fn base_url(&self) -> String {
        let configured = self.config.raika_base_url.trim().trim_end_matches('/');
        if configured.is_empty() {
            "https://api.raika.gg".to_string()
        } else {
            configured.to_string()
        }
    }

    pub fn auth_header_mode(&self) -> String {
        let configured = self.config.raika_auth_header.trim().to_ascii_lowercase();
        if configured.is_empty() {
            "both".to_string()
        } else {
            configured
        }
    }

    fn check_endpoint(&self) -> String {
        let endpoint = self.config.raika_check_endpoint.trim();
        if endpoint.is_empty() {
            "/v1/checks".to_string()
        } else {
            endpoint.to_string()
        }
    }

    fn checks_url(&self) -> String {
        let endpoint = self.check_endpoint();
        if endpoint.starts_with("http://") || endpoint.starts_with("https://") {
            endpoint.trim_end_matches('/').to_string()
        } else {
            format!(
                "{}/{}",
                self.base_url(),
                endpoint.trim_start_matches('/')
            )
        }
    }

    fn attach_auth(&self, builder: reqwest::RequestBuilder, key: &str) -> reqwest::RequestBuilder {
        // Raika accepts either HTTPBearer (Authorization: Bearer) or APIKeyHeader
        // (X-API-Key). `both` sends both headers, which the API accepts.
        match self.auth_header_mode().as_str() {
            "bearer" => builder.bearer_auth(key),
            "x-api-key" | "x_api_key" => builder.header("X-API-Key", key),
            _ => builder.bearer_auth(key).header("X-API-Key", key),
        }
    }

    fn timeout_error(&self) -> RaikaClientError {
        RaikaClientError::new(
            StatusCode::GATEWAY_TIMEOUT,
            "raika_timeout",
            "Raika API request timed out. Try again shortly.",
        )
    }

    fn transport_error(&self, err: reqwest::Error) -> RaikaClientError {
        if err.is_timeout() {
            return self.timeout_error();
        }
        RaikaClientError::new(
            StatusCode::BAD_GATEWAY,
            "raika_unavailable",
            format!("Could not reach Raika API at {}.", self.base_url()),
        )
    }

    fn map_upstream_error(&self, status: StatusCode, retry_after: Option<String>, body: &str) -> RaikaClientError {
        let (mapped_status, code, message) = match status.as_u16() {
            401 => (
                StatusCode::UNAUTHORIZED,
                "raika_unauthorized",
                "Raika API rejected the API key (401 Unauthorized). Check RAIKA_API_KEY on the backend.".to_string(),
            ),
            404 => (
                StatusCode::NOT_FOUND,
                "raika_not_found",
                "Raika check or resource was not found for this API key (404 Not Found).".to_string(),
            ),
            409 => (
                StatusCode::CONFLICT,
                "raika_conflict",
                "Raika API reported a conflict (409 Conflict). Wait for an active check to finish or cancel it, then try again.".to_string(),
            ),
            429 => (
                StatusCode::TOO_MANY_REQUESTS,
                "raika_rate_limited",
                "Raika API rate limit reached (429 Too Many Requests). Try again later.".to_string(),
            ),
            s if (400..500).contains(&s) => (
                status,
                "raika_bad_request",
                format!("Raika API rejected the request (HTTP {s})."),
            ),
            s => (
                StatusCode::BAD_GATEWAY,
                "raika_upstream_error",
                format!("Raika API returned an unexpected error (HTTP {s})."),
            ),
        };
        let mut error = RaikaClientError::new(mapped_status, code, message);
        error.retry_after = retry_after;
        // Include a bounded sanitized detail when the upstream returned a message.
        if !body.trim().is_empty() && status.as_u16() != 401 {
            let snippet: String = body.trim().chars().take(240).collect();
            if !snippet.is_empty() {
                error.message = format!("{} Detail: {snippet}", error.message);
            }
        }
        error
    }

    async fn send_json(
        &self,
        builder: reqwest::RequestBuilder,
        context: &str,
    ) -> Result<Value, RaikaClientError> {
        let response = builder.send().await.map_err(|e| self.transport_error(e))?;
        let status = StatusCode::from_u16(response.status().as_u16()).unwrap_or(StatusCode::BAD_GATEWAY);
        let retry_after = response
            .headers()
            .get(header::RETRY_AFTER)
            .and_then(|v| v.to_str().ok())
            .map(str::to_string);
        let text = response.text().await.unwrap_or_default();
        if !status.is_success() {
            return Err(self.map_upstream_error(status, retry_after, &text));
        }
        serde_json::from_str::<Value>(&text).map_err(|_| {
            RaikaClientError::new(
                StatusCode::BAD_GATEWAY,
                "raika_invalid_response",
                format!("Raika API returned invalid JSON for {context}."),
            )
        })
    }

    /// Official Raika Checker API flow (https://api.raika.gg/docs):
    ///
    /// 1. `POST /v1/checks` with `sections` creates a one-time OAuth check and
    ///    returns `auth_url` + `id`.
    /// 2. The account owner opens `auth_url` and approves the check.
    /// 3. Poll `GET /v1/checks/{id}` and fetch `GET /v1/checks/{id}/result` when
    ///    the status is `completed`.
    ///
    /// Pass a `chk_...` check ID in `query` (or `authorization_code`) to resume
    /// polling. Leave both empty to start a new check.
    #[allow(dead_code)]
    pub async fn lookup(
        &self,
        query: &str,
        authorization_code: Option<&str>,
    ) -> Result<RaikaLookupOutcome, RaikaClientError> {
        self.lookup_with_images(query, authorization_code, None).await
    }

    /// Start or resume a Raika check with explicit image-generation options.
    pub async fn lookup_with_images(
        &self,
        query: &str,
        authorization_code: Option<&str>,
        image_options: Option<&project_r_shared::RaikaImageOptions>,
    ) -> Result<RaikaLookupOutcome, RaikaClientError> {
        let key = self.api_key().ok_or_else(|| {
            RaikaClientError::new(
                StatusCode::SERVICE_UNAVAILABLE,
                "raika_not_configured",
                "RAIKA_API_KEY is not configured on this server",
            )
        })?;

        let query = query.trim();
        let auth_code = authorization_code.map(str::trim).filter(|s| !s.is_empty());

        if query.starts_with("chk_") {
            return self.resolve_check_id(query).await;
        }
        let check_id_alias = match auth_code {
            Some(code) if code.starts_with("chk_") => Some(code),
            Some(_) => {
                return Err(RaikaClientError::new(
                    StatusCode::BAD_REQUEST,
                    "raika_bad_request",
                    "Raika API uses one-time Epic OAuth checks. Leave query blank to start a new check, or pass a check ID starting with `chk_`.",
                ));
            }
            None => None,
        };
        if let Some(check_id) = check_id_alias {
            return self.resolve_check_id(check_id).await;
        }
        if !query.is_empty() {
            return Err(RaikaClientError::new(
                StatusCode::BAD_REQUEST,
                "raika_bad_request",
                "Raika API uses one-time Epic OAuth checks. Leave query blank to start a new check, or pass a check ID starting with `chk_`.",
            ));
        }

        let images = image_options.cloned().unwrap_or_default().sanitized();
        let body = json!({
            "sections": ["account", "locker", "styles", "vbucks", "title"],
            "images": {
                "categories": images.categories,
                "style": images.style,
                "format": images.format,
                "ratio": images.ratio
            }
        });
        let mut builder = self.http.post(self.checks_url()).json(&body);
        builder = self.attach_auth(builder, &key);
        let created = self.send_json(builder, "check creation").await?;

        let status = created["status"]
            .as_str()
            .unwrap_or("")
            .trim()
            .to_ascii_lowercase();
        let check_id = created["id"].as_str().unwrap_or("").trim().to_string();
        let auth_url = created["auth_url"].as_str().map(str::to_string);
        let auth_expires_at = created["auth_expires_at"].as_str().map(str::to_string);

        if matches!(status.as_str(), "failed" | "expired" | "cancelled" | "canceled") {
            return Err(RaikaClientError::new(
                StatusCode::UNPROCESSABLE_ENTITY,
                "raika_check_failed",
                format!("Raika check {status}. Start a new check and try again."),
            ));
        }

        if status == "completed" || status == "success" {
            let inline_payload = created.get("data").is_some()
                || created.get("locker").is_some()
                || created.get("items").is_some()
                || created.get("profileChanges").is_some()
                || created.get("result").is_some();
            if inline_payload {
                return Ok(RaikaLookupOutcome::Import(created));
            }
            if check_id.starts_with("chk_") {
                return self.resolve_check_id(&check_id).await;
            }
            return Ok(RaikaLookupOutcome::Import(created));
        }

        if !check_id.is_empty() {
            return Ok(RaikaLookupOutcome::PendingAuth {
                check_id,
                auth_url,
                auth_expires_at,
                status: if status.is_empty() {
                    "waiting_auth".to_string()
                } else {
                    status
                },
            });
        }

        let inline_payload = created.get("data").is_some()
            || created.get("locker").is_some()
            || created.get("items").is_some()
            || created.get("profileChanges").is_some()
            || created.get("result").is_some();
        if inline_payload {
            return Ok(RaikaLookupOutcome::Import(created));
        }

        Err(RaikaClientError::new(
            StatusCode::BAD_GATEWAY,
            "raika_invalid_response",
            "Raika API did not return a check ID or auth_url for check creation.",
        ))
    }

    async fn resolve_check_id(&self, check_id: &str) -> Result<RaikaLookupOutcome, RaikaClientError> {
        let key = self.api_key().ok_or_else(|| {
            RaikaClientError::new(
                StatusCode::SERVICE_UNAVAILABLE,
                "raika_not_configured",
                "RAIKA_API_KEY is not configured on this server",
            )
        })?;
        let check_id = check_id.trim().trim_end_matches('/');
        if check_id.is_empty() || check_id.contains('/') {
            return Err(RaikaClientError::new(
                StatusCode::BAD_REQUEST,
                "raika_bad_request",
                "Invalid Raika check ID. Use the `chk_...` ID returned when the check was created.",
            ));
        }
        let base = self.checks_url();
        let status_url = format!("{base}/{check_id}");
        let mut builder = self.http.get(&status_url);
        builder = self.attach_auth(builder, &key);
        let status_body = self.send_json(builder, "check status").await?;
        let status = status_body["status"]
            .as_str()
            .unwrap_or("")
            .trim()
            .to_ascii_lowercase();
        let auth_url = status_body["auth_url"].as_str().map(str::to_string);
        let auth_expires_at = status_body["auth_expires_at"].as_str().map(str::to_string);

        if matches!(status.as_str(), "failed" | "expired" | "cancelled" | "canceled") {
            let detail = status_body["error"]
                .as_object()
                .map(|map| {
                    map.iter()
                        .filter_map(|(k, v)| v.as_str().map(|s| format!("{k}: {s}")))
                        .collect::<Vec<_>>()
                        .join(", ")
                })
                .filter(|s| !s.is_empty())
                .map(|s| format!(" ({s})"))
                .unwrap_or_default();
            return Err(RaikaClientError::new(
                StatusCode::UNPROCESSABLE_ENTITY,
                "raika_check_failed",
                format!("Raika check {check_id} ended with status {status}{detail}."),
            ));
        }

        if status == "completed" || status == "success" || status_body.get("result").is_some() {
            let result_url = format!("{base}/{check_id}/result");
            let mut builder = self.http.get(&result_url);
            builder = self.attach_auth(builder, &key);
            match self.send_json(builder, "check result").await {
                Ok(result) => return Ok(RaikaLookupOutcome::Import(result)),
                Err(err) if err.code == "raika_not_found" || err.code == "raika_conflict" => {
                    if status_body.get("data").is_some()
                        || status_body.get("locker").is_some()
                        || status_body.get("items").is_some()
                    {
                        return Ok(RaikaLookupOutcome::Import(status_body));
                    }
                    return Err(err);
                }
                Err(err) => return Err(err),
            }
        }

        Ok(RaikaLookupOutcome::PendingAuth {
            check_id: check_id.to_string(),
            auth_url,
            auth_expires_at,
            status: if status.is_empty() {
                "waiting_auth".to_string()
            } else {
                status
            },
        })
    }
}

/// Collect image URLs from a completed Raika result, for example
/// `{"images": {"outfit": "https://..."}}` or `{"data": {"images": ...}}`.
pub fn extract_raika_image_urls(payload: &Value) -> HashMap<String, String> {
    fn collect(value: &Value, out: &mut HashMap<String, String>) {
        let Some(map) = value.as_object() else {
            return;
        };
        if let Some(images) = map.get("images").and_then(Value::as_object) {
            for (name, raw_url) in images {
                let Some(url) = raw_url.as_str().map(str::trim) else {
                    continue;
                };
                if url.starts_with("https://") || url.starts_with("http://") {
                    out.entry(name.clone()).or_insert_with(|| url.to_string());
                }
            }
        }
        for key in ["data", "result", "locker", "account"] {
            if let Some(child) = map.get(key) {
                collect(child, out);
            }
        }
    }
    let mut out = HashMap::new();
    collect(payload, &mut out);
    out
}

/// Shared reqwest client used by the backend integration services.
pub fn build_raika_http_client() -> reqwest::Client {
    reqwest::Client::builder()
        .timeout(Duration::from_secs(15))
        .connect_timeout(Duration::from_secs(10))
        .user_agent(format!("ProjectR-Backend/{}", env!("CARGO_PKG_VERSION")))
        .build()
        .unwrap_or_else(|_| reqwest::Client::new())
}

use project_r_shared::{
    is_template_compatible_with_build, template_category, AccountVault, McpItem, RaikaSyncRequest,
    VariantSelection,
};
use std::collections::{HashMap, HashSet};
use uuid::Uuid;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RaikaApplyOutcome {
    pub imported_count: usize,
    pub duplicate_count: usize,
    pub skipped_incompatible_count: usize,
    pub profile_revision: i64,
    pub category_breakdown: HashMap<String, usize>,
}

/// Set-based view of existing athena items. Matches the same rules as
/// `shop_ai::items_contain_template` without scanning every item per import.
struct ExistingTemplateIndex {
    exact: HashSet<String>,
    bare: HashSet<String>,
    unprefixed: HashSet<String>,
}

impl ExistingTemplateIndex {
    fn from_items(items: &std::collections::BTreeMap<String, McpItem>) -> Self {
        let mut index = Self {
            exact: HashSet::new(),
            bare: HashSet::new(),
            unprefixed: HashSet::new(),
        };
        for (key, item) in items {
            index.insert(key);
            index.insert(&item.template_id);
        }
        index
    }

    fn insert(&mut self, value: &str) {
        let lower = value.trim().to_ascii_lowercase();
        if lower.is_empty() {
            return;
        }
        if let Some((_, bare)) = lower.split_once(':') {
            if !bare.is_empty() {
                self.bare.insert(bare.to_string());
            }
        } else {
            self.bare.insert(lower.clone());
            self.unprefixed.insert(lower.clone());
        }
        self.exact.insert(lower);
    }

    fn matches(&self, template_id: &str) -> bool {
        let right = template_id.trim().to_ascii_lowercase();
        if right.is_empty() {
            return false;
        }
        if self.exact.contains(&right) {
            return true;
        }
        if let Some((_, bare)) = right.split_once(':') {
            self.unprefixed.contains(bare)
        } else {
            self.bare.contains(&right)
        }
    }
}

/// Apply normalized cosmetic template IDs to the account's `athena` profile.
/// The caller invokes this inside `VaultStore::mutate_account` so the profile
/// read-modify-write is covered by the single-writer redb transaction.
pub fn apply_import_to_vault<F>(
    vault: &mut AccountVault,
    extracted: Vec<String>,
    req: &RaikaSyncRequest,
    mut variants_for: F,
) -> Result<RaikaApplyOutcome, String>
where
    F: FnMut(&str) -> Vec<VariantSelection>,
{
    let mut candidates: Vec<String> = Vec::new();
    let mut skipped_incompatible_count = 0usize;
    let mut seen = HashSet::new();
    for template_id in extracted {
        let tid = template_id.trim();
        if tid.is_empty() || !seen.insert(tid.to_string()) {
            continue;
        }
        if crate::exclusivity::is_removed(tid) {
            continue;
        }
        if !is_template_compatible_with_build(tid, req.target_build.as_deref()) {
            skipped_incompatible_count += 1;
            continue;
        }
        candidates.push(tid.to_string());
    }

    let athena = vault
        .profiles
        .get_mut("athena")
        .ok_or_else(|| "athena profile missing".to_string())?;

    let mut cleared = false;
    if req.overwrite {
        let before = athena.items.len();
        athena.items.retain(|key, item| {
            key.starts_with("CosmeticLocker:")
                || item.template_id.starts_with("CosmeticLocker:")
                || key.starts_with("Currency:")
                || item.template_id.starts_with("Currency:")
        });
        cleared = athena.items.len() != before;
    }

    let mut existing = ExistingTemplateIndex::from_items(&athena.items);
    let mut imported_count = 0usize;
    let mut duplicate_count = 0usize;
    let mut category_breakdown: HashMap<String, usize> = HashMap::new();
    for template_id in candidates {
        if existing.matches(&template_id) {
            duplicate_count += 1;
            continue;
        }
        let variants = if req.grant_variants {
            variants_for(&template_id)
        } else {
            Vec::new()
        };
        let attributes = json!({
            "max_level_bonus": 0,
            "level": 1,
            "item_seen": true,
            "xp": 0,
            "variants": variants,
            "favorite": false,
        });
        let item_key = Uuid::new_v4().to_string();
        existing.insert(&item_key);
        existing.insert(&template_id);
        athena.items.insert(
            item_key,
            McpItem {
                template_id: template_id.clone(),
                attributes,
                quantity: 1,
            },
        );
        imported_count += 1;
        let category = template_category(&template_id).to_string();
        *category_breakdown.entry(category).or_insert(0) += 1;
    }

    if imported_count > 0 || cleared {
        athena.rvn += 1;
        athena.command_revision += 1;
        athena.updated = chrono::Utc::now();
    }

    Ok(RaikaApplyOutcome {
        imported_count,
        duplicate_count,
        skipped_incompatible_count,
        profile_revision: athena.rvn as i64,
        category_breakdown,
    })
}


#[cfg(test)]
mod client_tests {
    use super::*;
    use axum::extract::State as AxumState;
    use axum::http::{HeaderMap, HeaderMap as AxumHeaderMap};
    use axum::routing::{get, post};
    use axum::Router;
    use std::sync::{Arc, Mutex};

    #[derive(Clone, Default)]
    struct MockState {
        posts: Arc<Mutex<Vec<(Value, HeaderMap)>>>,
        gets: Arc<Mutex<Vec<String>>>,
        post_status: u16,
        post_body: Value,
        status_body: Value,
        result_body: Value,
        retry_after: Option<String>,
        status_code: u16,
    }

    async fn mock_create(
        AxumState(state): AxumState<MockState>,
        headers: AxumHeaderMap,
        Json(body): Json<Value>,
    ) -> (StatusCode, HeaderMap, Json<Value>) {
        let mut header_map = HeaderMap::new();
        if let Some(retry) = state.retry_after.clone() {
            header_map.insert(header::RETRY_AFTER, header::HeaderValue::from_str(&retry).unwrap());
        }
        state.posts.lock().unwrap().push((body, headers));
        (
            StatusCode::from_u16(state.post_status).unwrap_or(StatusCode::OK),
            header_map,
            Json(state.post_body.clone()),
        )
    }

    async fn mock_status(
        AxumState(state): AxumState<MockState>,
        axum::extract::Path(id): axum::extract::Path<String>,
        headers: AxumHeaderMap,
    ) -> (StatusCode, HeaderMap, Json<Value>) {
        state.gets.lock().unwrap().push(format!("status:{id}"));
        let mut header_map = HeaderMap::new();
        header_map.insert("x-mock-had-bearer", header::HeaderValue::from_str(if headers.get(header::AUTHORIZATION).is_some() { "yes" } else { "no" }).unwrap());
        (
            StatusCode::from_u16(state.status_code).unwrap_or(StatusCode::OK),
            header_map,
            Json(state.status_body.clone()),
        )
    }

    async fn mock_result(
        AxumState(state): AxumState<MockState>,
        axum::extract::Path(id): axum::extract::Path<String>,
    ) -> (StatusCode, Json<Value>) {
        state.gets.lock().unwrap().push(format!("result:{id}"));
        (StatusCode::OK, Json(state.result_body.clone()))
    }

    async fn start_mock(state: MockState) -> (String, tokio::task::JoinHandle<()>) {
        let app = Router::new()
            .route("/v1/checks", post(mock_create))
            .route("/v1/checks/:id", get(mock_status))
            .route("/v1/checks/:id/result", get(mock_result))
            .with_state(state);
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let handle = tokio::spawn(async move {
            let _ = axum::serve(listener, app).await;
        });
        (format!("http://{addr}"), handle)
    }

    fn test_config(base_url: &str, key: Option<&str>) -> ProjectRConfig {
        let mut cfg = ProjectRConfig::default();
        cfg.raika_api_key = key.map(str::to_string);
        cfg.raika_base_url = base_url.to_string();
        cfg.raika_auth_header = "both".to_string();
        cfg.raika_check_endpoint = "/v1/checks".to_string();
        cfg
    }

    #[tokio::test]
    async fn missing_key_returns_503_with_exact_message() {
        let cfg = test_config("http://127.0.0.1:1", None);
        let client = RaikaApiClient::new(cfg, build_raika_http_client());
        let err = client.lookup("some-account", None).await.unwrap_err();
        assert_eq!(err.status, StatusCode::SERVICE_UNAVAILABLE);
        assert_eq!(err.message, "RAIKA_API_KEY is not configured on this server");
        assert_eq!(err.code, "raika_not_configured");
    }

    #[tokio::test]
    async fn sends_both_auth_headers_and_creates_oauth_check() {
        let mock = MockState {
            post_status: 202,
            post_body: json!({
                "id": "chk_mock_1",
                "status": "waiting_auth",
                "auth_url": "https://example.test/auth/chk_mock_1",
                "auth_expires_at": "2027-01-01T00:15:00Z",
                "status_url": "/v1/checks/chk_mock_1"
            }),
            ..Default::default()
        };
        let (base, handle) = start_mock(mock.clone()).await;
        let client = RaikaApiClient::new(test_config(&base, Some("test-key")), build_raika_http_client());
        let out = client.lookup("", None).await.unwrap();
        match out {
            RaikaLookupOutcome::PendingAuth { check_id, auth_url, auth_expires_at, status } => {
                assert_eq!(check_id, "chk_mock_1");
                assert_eq!(auth_url.as_deref(), Some("https://example.test/auth/chk_mock_1"));
                assert_eq!(auth_expires_at.as_deref(), Some("2027-01-01T00:15:00Z"));
                assert_eq!(status, "waiting_auth");
            }
            other => panic!("unexpected outcome: {other:?}"),
        }
        let posts = mock.posts.lock().unwrap();
        assert_eq!(posts.len(), 1);
        let (body, headers) = &posts[0];
        let sections = body["sections"].as_array().expect("sections array");
        assert!(sections.iter().any(|s| s == "locker"));
        assert!(sections.iter().any(|s| s == "account"));
        let images = body["images"].as_object().expect("images options");
        let categories = images["categories"].as_array().expect("image categories");
        assert!(categories.iter().any(|c| c == "outfit"));
        assert!(categories.iter().any(|c| c == "all_items"));
        assert_eq!(images["format"], "png");
        assert_eq!(images["ratio"], "1:1");
        assert!(body.get("query").is_none());
        assert!(body.get("authorization_code").is_none());
        assert_eq!(headers.get(header::AUTHORIZATION).unwrap(), "Bearer test-key");
        assert_eq!(headers.get("x-api-key").unwrap(), "test-key");
        drop(posts);
        handle.abort();

        // Inline completed payloads remain supported by the parser.
        let mock2 = MockState {
            post_status: 200,
            post_body: json!({"data": {"locker": {"outfits": ["CID_028_Athena_Commando_F"]}}}),
            ..Default::default()
        };
        let (base2, handle2) = start_mock(mock2).await;
        let client2 = RaikaApiClient::new(test_config(&base2, Some("test-key")), build_raika_http_client());
        let out2 = client2.lookup("", None).await.unwrap();
        assert!(matches!(out2, RaikaLookupOutcome::Import(_)));
        handle2.abort();
    }

    #[tokio::test]
    async fn passes_custom_raika_image_options_to_check_creation() {
        let mock = MockState {
            post_status: 202,
            post_body: json!({
                "id": "chk_mock_img",
                "status": "waiting_auth",
                "auth_url": "https://example.test/auth/chk_mock_img"
            }),
            ..Default::default()
        };
        let (base, handle) = start_mock(mock.clone()).await;
        let client = RaikaApiClient::new(test_config(&base, Some("test-key")), build_raika_http_client());
        let opts = project_r_shared::RaikaImageOptions {
            categories: vec!["wrap".into(), "pickaxe".into(), "outfit".into()],
            style: 9,
            format: "jpeg".into(),
            ratio: "16:9".into(),
        };
        let out = client.lookup_with_images("", None, Some(&opts)).await.unwrap();
        assert!(matches!(out, RaikaLookupOutcome::PendingAuth { .. }));
        let posts = mock.posts.lock().unwrap();
        let body = &posts[0].0;
        let images = body["images"].as_object().expect("images options");
        let categories = images["categories"].as_array().expect("categories");
        assert_eq!(categories.len(), 3);
        assert_eq!(categories[0], "wrap");
        assert_eq!(images["style"], 9);
        assert_eq!(images["format"], "jpeg");
        assert_eq!(images["ratio"], "16:9");
        drop(posts);
        handle.abort();
    }

    #[test]
    fn extracts_raika_image_urls_from_result_and_nested_data() {
        let payload = json!({
            "images": {
                "outfit": "https://cdn.raika.gg/outfit.png",
                "bad": "javascript:alert(1)"
            },
            "data": {
                "images": { "all_items": "https://cdn.raika.gg/all.png" }
            }
        });
        let images = extract_raika_image_urls(&payload);
        assert_eq!(images.get("outfit").map(String::as_str), Some("https://cdn.raika.gg/outfit.png"));
        assert_eq!(images.get("all_items").map(String::as_str), Some("https://cdn.raika.gg/all.png"));
        assert!(!images.contains_key("bad"));
    }

    #[tokio::test]
    async fn rejects_username_queries_and_raw_auth_codes() {
        let cfg = test_config("http://127.0.0.1:1", Some("key"));
        let client = RaikaApiClient::new(cfg, build_raika_http_client());
        let err = client.lookup("some-username", None).await.unwrap_err();
        assert_eq!(err.status, StatusCode::BAD_REQUEST);
        assert_eq!(err.code, "raika_bad_request");
        assert!(err.message.contains("chk_"));
        let err_code = client.lookup("", Some("raw-epic-code")).await.unwrap_err();
        assert_eq!(err_code.status, StatusCode::BAD_REQUEST);
        assert!(err_code.message.contains("chk_"));
    }

    #[tokio::test]
    async fn maps_upstream_401_404_and_429_into_structured_errors() {
        for (upstream, expected, code) in [
            (401u16, StatusCode::UNAUTHORIZED, "raika_unauthorized"),
            (404u16, StatusCode::NOT_FOUND, "raika_not_found"),
            (429u16, StatusCode::TOO_MANY_REQUESTS, "raika_rate_limited"),
        ] {
            let mock = MockState {
                post_status: upstream,
                post_body: json!({"error": "upstream failure"}),
                retry_after: if upstream == 429 { Some("30".to_string()) } else { None },
                ..Default::default()
            };
            let (base, handle) = start_mock(mock).await;
            let client = RaikaApiClient::new(test_config(&base, Some("bad-key")), build_raika_http_client());
            let err = client.lookup("", None).await.unwrap_err();
            assert_eq!(err.status, expected, "upstream={upstream}");
            assert_eq!(err.code, code, "upstream={upstream}");
            if upstream == 429 {
                assert_eq!(err.retry_after.as_deref(), Some("30"));
                let response = err.into_response();
                assert_eq!(response.status(), StatusCode::TOO_MANY_REQUESTS);
                assert_eq!(response.headers().get(header::RETRY_AFTER).unwrap(), "30");
            } else {
                assert!(err.message.contains(&upstream.to_string()) || err.message.contains("not found"));
            }
            handle.abort();
        }
    }

    #[tokio::test]
    async fn configurable_endpoint_and_auth_header_mode() {
        let mock = MockState {
            post_status: 200,
            post_body: json!({"items": ["CID_1"]}),
            ..Default::default()
        };
        let (base, handle) = start_mock(mock.clone()).await;
        let mut cfg = test_config(&base, Some("bearer-only-key"));
        cfg.raika_auth_header = "bearer".to_string();
        let client = RaikaApiClient::new(cfg, build_raika_http_client());
        let _ = client.lookup("", None).await.unwrap();
        {
            let posts = mock.posts.lock().unwrap();
            let (_, headers) = &posts[0];
            assert_eq!(headers.get(header::AUTHORIZATION).unwrap(), "Bearer bearer-only-key");
            assert!(headers.get("x-api-key").is_none());
        }
        handle.abort();
    }

    #[tokio::test]
    async fn polling_check_id_fetches_completed_result() {
        let mock = MockState {
            status_body: json!({"id": "chk_done", "status": "waiting_auth"}),
            result_body: json!({"data": {"locker": {"outfits": ["CID_Poll"]}}}),
            ..Default::default()
        };
        let (base, handle) = start_mock(mock.clone()).await;
        let client = RaikaApiClient::new(test_config(&base, Some("key")), build_raika_http_client());
        let pending = client.lookup("chk_done", None).await.unwrap();
        assert!(matches!(pending, RaikaLookupOutcome::PendingAuth { .. }));
        handle.abort();

        let mock_done = MockState {
            status_body: json!({"id": "chk_done", "status": "completed"}),
            result_body: json!({"data": {"locker": {"outfits": ["CID_Poll"]}}}),
            ..Default::default()
        };
        let (base2, handle2) = start_mock(mock_done.clone()).await;
        let client2 = RaikaApiClient::new(test_config(&base2, Some("key")), build_raika_http_client());
        let done = client2.lookup("chk_done", None).await.unwrap();
        match done {
            RaikaLookupOutcome::Import(v) => {
                assert_eq!(v["data"]["locker"]["outfits"][0], "CID_Poll");
            }
            other => panic!("unexpected outcome: {other:?}"),
        }
        let gets = mock_done.gets.lock().unwrap();
        assert!(gets.iter().any(|g| g == "status:chk_done"));
        assert!(gets.iter().any(|g| g == "result:chk_done"));
        drop(gets);
        handle2.abort();
    }
}

#[cfg(test)]
mod import_tests {
    use super::*;
    use crate::catalog::build_default_vault;
    use crate::shop_ai::items_contain_template;
    use project_r_shared::{extract_cosmetic_ids, ProjectRConfig, ProgressionMode};
    use serde_json::Value;

    fn raw_request(payload: Value, overwrite: bool, target_build: Option<&str>, grant_variants: bool) -> RaikaSyncRequest {
        RaikaSyncRequest {
            source: project_r_shared::RaikaSource::RawJson { payload },
            overwrite,
            target_build: target_build.map(str::to_string),
            grant_variants,
            images: None,
        }
    }

    fn test_vault() -> AccountVault {
        build_default_vault("TestAccount", "TestPlayer", ProgressionMode::Progression, 13500, 3)
    }

    #[test]
    fn merge_deduplicates_and_inserts_uuid_keys_with_standard_attributes() {
        let mut vault = test_vault();
        let old_rvn = vault.profiles["athena"].rvn;
        let old_cmd = vault.profiles["athena"].command_revision;
        // Seed one owned item with a legacy template-ID key.
        vault
            .profiles
            .get_mut("athena")
            .unwrap()
            .items
            .insert(
                "AthenaCharacter:CID_028_Athena_Commando_F".to_string(),
                McpItem {
                    template_id: "AthenaCharacter:CID_028_Athena_Commando_F".to_string(),
                    attributes: json!({"item_seen": true}),
                    quantity: 1,
                },
            );
        let payload = json!({
            "data": {
                "locker": {
                    "outfits": ["CID_028_Athena_Commando_F", "CID_New_Outfit"],
                    "backblings": ["BID_New_Backbling"],
                    "pickaxes": ["Pickaxe_New"]
                }
            }
        });
        let ids = extract_cosmetic_ids(&payload);
        let req = raw_request(payload.clone(), false, Some("14.60"), false);
        let outcome = apply_import_to_vault(&mut vault, ids, &req, |_| Vec::new()).unwrap();
        assert_eq!(outcome.imported_count, 3);
        assert_eq!(outcome.duplicate_count, 1);
        assert_eq!(outcome.skipped_incompatible_count, 0);
        assert_eq!(outcome.category_breakdown.get("AthenaCharacter"), Some(&1));
        assert_eq!(outcome.category_breakdown.get("AthenaBackpack"), Some(&1));
        assert_eq!(outcome.category_breakdown.get("AthenaPickaxe"), Some(&1));
        let athena = &vault.profiles["athena"];
        assert_eq!(athena.rvn, old_rvn + 1);
        assert_eq!(athena.command_revision, old_cmd + 1);
        assert_eq!(outcome.profile_revision, (old_rvn + 1) as i64);

        // Legacy template key preserved; new items use UUID v4 keys.
        assert!(athena.items.contains_key("AthenaCharacter:CID_028_Athena_Commando_F"));
        let imported: Vec<_> = athena
            .items
            .iter()
            .filter(|(_, item)| {
                item.template_id == "AthenaCharacter:CID_New_Outfit"
                    || item.template_id == "AthenaBackpack:BID_New_Backbling"
                    || item.template_id == "AthenaPickaxe:Pickaxe_New"
            })
            .collect();
        assert_eq!(imported.len(), 3);
        for (key, item) in imported {
            let parsed = Uuid::parse_str(key).expect("key must be UUID");
            assert_eq!(parsed.get_version_num(), 4);
            assert_eq!(item.quantity, 1);
            for attr in ["max_level_bonus", "level", "item_seen", "xp", "variants", "favorite"] {
                assert!(item.attributes.get(attr).is_some(), "missing {attr}");
            }
            assert_eq!(item.attributes["max_level_bonus"], 0);
            assert_eq!(item.attributes["level"], 1);
            assert_eq!(item.attributes["item_seen"], true);
            assert_eq!(item.attributes["xp"], 0);
            assert_eq!(item.attributes["favorite"], false);
            assert!(item.attributes["variants"].is_array());
        }

        // Importing the same payload again counts duplicates and leaves rvn unchanged.
        let ids2 = extract_cosmetic_ids(&payload);
        let outcome2 = apply_import_to_vault(&mut vault, ids2, &req, |_| Vec::new()).unwrap();
        assert_eq!(outcome2.imported_count, 0);
        assert_eq!(outcome2.duplicate_count, 4);
        assert_eq!(vault.profiles["athena"].rvn, old_rvn + 1);
    }

    #[test]
    fn overwrite_replaces_cosmetics_but_preserves_locker_and_currency() {
        let mut vault = test_vault();
        vault.vbucks = 7777;
        let athena_before = vault.profiles["athena"].items.clone();
        assert!(athena_before.keys().any(|k| !k.starts_with("CosmeticLocker:") && !k.starts_with("Currency:")));
        assert!(athena_before.contains_key("CosmeticLocker:cosmeticlocker_athena"));
        // Add a currency item to athena to verify currency retention directly.
        vault.profiles.get_mut("athena").unwrap().items.insert(
            "Currency:MtxPurchased".to_string(),
            McpItem {
                template_id: "Currency:MtxPurchased".to_string(),
                attributes: json!({}),
                quantity: 500,
            },
        );
        let common_core_currency = vault.profiles["common_core"].items.get("Currency:MtxPurchased").cloned();
        let payload = json!({"items": ["CID_Only_After_Overwrite"]});
        let ids = extract_cosmetic_ids(&payload);
        let req = raw_request(payload, true, Some("44.10"), false);
        let outcome = apply_import_to_vault(&mut vault, ids, &req, |_| Vec::new()).unwrap();
        assert_eq!(outcome.imported_count, 1);
        assert_eq!(outcome.duplicate_count, 0);
        let athena = &vault.profiles["athena"];
        assert!(athena.items.contains_key("CosmeticLocker:cosmeticlocker_athena"));
        assert!(athena.items.contains_key("Currency:MtxPurchased"));
        assert_eq!(athena.items.get("Currency:MtxPurchased").unwrap().quantity, 500);
        assert_eq!(athena.items.len(), 3, "locker + currency + imported outfit");
        assert!(items_contain_template(&athena.items, "AthenaCharacter:CID_Only_After_Overwrite"));
        assert!(athena.items.values().all(|item| {
            item.template_id.starts_with("CosmeticLocker:")
                || item.template_id.starts_with("Currency:")
                || item.template_id == "AthenaCharacter:CID_Only_After_Overwrite"
        }));
        // Vault-level currency and common_core profile currency are untouched.
        assert_eq!(vault.vbucks, 7777);
        assert_eq!(
            vault.profiles["common_core"].items.get("Currency:MtxPurchased").map(|i| i.quantity),
            common_core_currency.map(|i| i.quantity)
        );
    }

    #[test]
    fn build_filter_skips_kicks_for_14_60_and_keeps_for_44_10() {
        let payload = json!({
            "items": ["CID_Outfit_1", "Shoes_TestShoe", "BID_Back_1"]
        });
        let ids = extract_cosmetic_ids(&payload);
        assert_eq!(ids.len(), 3);

        let mut vault = test_vault();
        let req = raw_request(payload.clone(), true, Some("14.60"), false);
        let outcome = apply_import_to_vault(&mut vault, ids.clone(), &req, |_| Vec::new()).unwrap();
        assert_eq!(outcome.imported_count, 2);
        assert_eq!(outcome.skipped_incompatible_count, 1);
        let athena = &vault.profiles["athena"];
        assert!(!items_contain_template(&athena.items, "AthenaShoe:Shoes_TestShoe"));
        assert!(athena.items.values().all(|item| !item.template_id.starts_with("AthenaShoe:")));
        assert!(items_contain_template(&athena.items, "AthenaCharacter:CID_Outfit_1"));
        assert!(items_contain_template(&athena.items, "AthenaBackpack:BID_Back_1"));
        assert_eq!(outcome.category_breakdown.get("AthenaShoe"), None);

        let mut vault2 = test_vault();
        let req2 = raw_request(payload, true, Some("44.10"), false);
        let outcome2 = apply_import_to_vault(&mut vault2, ids, &req2, |_| Vec::new()).unwrap();
        assert_eq!(outcome2.imported_count, 3);
        assert_eq!(outcome2.skipped_incompatible_count, 0);
        assert_eq!(outcome2.category_breakdown.get("AthenaShoe"), Some(&1));
        assert!(items_contain_template(&vault2.profiles["athena"].items, "AthenaShoe:Shoes_TestShoe"));
    }

    #[tokio::test]
    async fn mock_http_raika_end_to_end_with_vault_store() {
        use crate::db::VaultStore;
        use super::{build_raika_http_client, RaikaApiClient, RaikaLookupOutcome};
        use axum::extract::{Path as AxumPath, State as AxumState};
        use axum::http::StatusCode;
        use axum::routing::{get, post};
        use axum::{Json, Router};
        use std::sync::{Arc, Mutex};

        #[derive(Clone, Default)]
        struct MockState {
            posts: Arc<Mutex<usize>>,
            gets: Arc<Mutex<Vec<String>>>,
            created_sections: Arc<Mutex<Vec<String>>>,
        }

        async fn create_check(
            AxumState(state): AxumState<MockState>,
            Json(body): Json<Value>,
        ) -> (StatusCode, Json<Value>) {
            *state.posts.lock().unwrap() += 1;
            let sections = body["sections"]
                .as_array()
                .map(|items| {
                    items
                        .iter()
                        .filter_map(|v| v.as_str().map(str::to_string))
                        .collect::<Vec<_>>()
                })
                .unwrap_or_default();
            *state.created_sections.lock().unwrap() = sections;
            (
                StatusCode::ACCEPTED,
                Json(json!({
                    "id": "chk_mock_e2e",
                    "status": "waiting_auth",
                    "auth_url": "https://example.test/auth/chk_mock_e2e",
                    "auth_expires_at": "2027-01-01T00:15:00Z",
                    "status_url": "/v1/checks/chk_mock_e2e"
                })),
            )
        }

        async fn check_status(
            AxumState(state): AxumState<MockState>,
            AxumPath(id): AxumPath<String>,
        ) -> (StatusCode, Json<Value>) {
            state.gets.lock().unwrap().push(format!("status:{id}"));
            match id.as_str() {
                "chk_unauthorized" => (
                    StatusCode::UNAUTHORIZED,
                    Json(json!({"detail": "Invalid API key"})),
                ),
                "chk_rate_limited" => (
                    StatusCode::TOO_MANY_REQUESTS,
                    Json(json!({"detail": "slow down"})),
                ),
                "chk_running" => (
                    StatusCode::OK,
                    Json(json!({"id": id, "status": "running", "sections": ["locker"]})),
                ),
                _ => (
                    StatusCode::OK,
                    Json(json!({
                        "id": id,
                        "status": "completed",
                        "sections": ["account", "locker", "styles", "vbucks", "title"],
                        "auth_url": null
                    })),
                ),
            }
        }

        async fn check_result(
            AxumState(state): AxumState<MockState>,
            AxumPath(id): AxumPath<String>,
        ) -> (StatusCode, Json<Value>) {
            state.gets.lock().unwrap().push(format!("result:{id}"));
            (
                StatusCode::OK,
                Json(json!({
                    "id": id,
                    "status": "completed",
                    "data": {
                        "locker": {
                            "outfits": ["CID_Mock_Outfit"],
                            "items": ["Shoes_Mock_Kicks"]
                        }
                    },
                    "images": {}
                })),
            )
        }

        let mock_state = MockState::default();
        let app = Router::new()
            .route("/v1/checks", post(create_check))
            .route("/v1/checks/:id", get(check_status))
            .route("/v1/checks/:id/result", get(check_result))
            .with_state(mock_state.clone());
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let server = tokio::spawn(async move {
            let _ = axum::serve(listener, app).await;
        });

        let mut cfg = ProjectRConfig::default();
        cfg.project.progression_mode = ProgressionMode::Progression;
        cfg.raika_api_key = Some("test-key".to_string());
        cfg.raika_base_url = format!("http://{addr}");
        cfg.raika_check_endpoint = "/v1/checks".to_string();
        let temp_dir = std::env::temp_dir().join(format!(
            "projectr-raika-test-{}",
            Uuid::new_v4()
        ));
        cfg.storage.database_dir = temp_dir.display().to_string();
        cfg.storage.database_file = temp_dir.join("offline_vault.redb").display().to_string();
        let store = VaultStore::open(&cfg).unwrap();
        let client = RaikaApiClient::new(cfg.clone(), build_raika_http_client());

        let err_401 = client.lookup("chk_unauthorized", None).await.unwrap_err();
        assert_eq!(err_401.status, StatusCode::UNAUTHORIZED);
        assert_eq!(err_401.code, "raika_unauthorized");
        let err_429 = client.lookup("chk_rate_limited", None).await.unwrap_err();
        assert_eq!(err_429.status, StatusCode::TOO_MANY_REQUESTS);
        assert_eq!(err_429.code, "raika_rate_limited");

        // Start a new OAuth check (blank query).
        let pending = client.lookup("", None).await.unwrap();
        match &pending {
            RaikaLookupOutcome::PendingAuth { check_id, status, .. } => {
                assert_eq!(check_id, "chk_mock_e2e");
                assert_eq!(status, "waiting_auth");
            }
            other => panic!("unexpected outcome: {other:?}"),
        }
        let sections = mock_state.created_sections.lock().unwrap().clone();
        assert!(sections.iter().any(|s| s == "locker"));
        assert!(sections.iter().any(|s| s == "account"));

        // Polling a running check stays pending.
        let running = client.lookup("chk_running", None).await.unwrap();
        assert!(matches!(running, RaikaLookupOutcome::PendingAuth { ref status, .. } if status == "running"));

        // Poll the authorized check: completed -> result endpoint -> import payload.
        let RaikaLookupOutcome::Import(payload) = client.lookup("chk_mock_e2e", None).await.unwrap() else {
            panic!("expected import payload");
        };
        assert_eq!(payload["data"]["locker"]["outfits"][0], "CID_Mock_Outfit");
        let extracted = extract_cosmetic_ids(&payload);
        assert_eq!(extracted.len(), 2);
        let req = raw_request(payload.clone(), false, Some("14.60"), false);
        let mut first_outcome = None;
        store
            .mutate_account("MockAccount", |vault| {
                let outcome = apply_import_to_vault(vault, extracted.clone(), &req, |_| Vec::new())?;
                first_outcome = Some(outcome);
                Ok(())
            })
            .unwrap();
        let first = first_outcome.unwrap();
        assert_eq!(first.imported_count, 1);
        assert_eq!(first.skipped_incompatible_count, 1);
        let vault = store.get_account("MockAccount").unwrap();
        let athena = &vault.profiles["athena"];
        assert!(items_contain_template(&athena.items, "AthenaCharacter:CID_Mock_Outfit"));
        assert!(!items_contain_template(&athena.items, "AthenaShoe:Shoes_Mock_Kicks"));
        assert!(athena.items.contains_key("CosmeticLocker:cosmeticlocker_athena"));
        let rvn_after_first = athena.rvn;

        // Merge again: duplicate is skipped, no revision bump.
        let mut second_outcome = None;
        store
            .mutate_account("MockAccount", |vault| {
                let outcome = apply_import_to_vault(vault, extracted.clone(), &req, |_| Vec::new())?;
                second_outcome = Some(outcome);
                Ok(())
            })
            .unwrap();
        let second = second_outcome.unwrap();
        assert_eq!(second.imported_count, 0);
        assert_eq!(second.duplicate_count, 1);
        assert_eq!(store.get_account("MockAccount").unwrap().profiles["athena"].rvn, rvn_after_first);

        // Overwrite with a new outfit keeps the locker and clears the old outfit.
        let overwrite_payload = json!({"items": ["CID_Replacement_Outfit"]});
        let overwrite_ids = extract_cosmetic_ids(&overwrite_payload);
        let overwrite_req = raw_request(overwrite_payload, true, Some("44.10"), false);
        let mut third_outcome = None;
        store
            .mutate_account("MockAccount", |vault| {
                let outcome = apply_import_to_vault(vault, overwrite_ids.clone(), &overwrite_req, |_| Vec::new())?;
                third_outcome = Some(outcome);
                Ok(())
            })
            .unwrap();
        let third = third_outcome.unwrap();
        assert_eq!(third.imported_count, 1);
        assert_eq!(third.profile_revision as u64, rvn_after_first + 1);
        let final_vault = store.get_account("MockAccount").unwrap();
        let final_athena = &final_vault.profiles["athena"];
        assert!(final_athena.items.contains_key("CosmeticLocker:cosmeticlocker_athena"));
        assert!(items_contain_template(&final_athena.items, "AthenaCharacter:CID_Replacement_Outfit"));
        assert!(!items_contain_template(&final_athena.items, "AthenaCharacter:CID_Mock_Outfit"));

        assert_eq!(*mock_state.posts.lock().unwrap(), 1);
        let gets = mock_state.gets.lock().unwrap();
        assert!(gets.iter().any(|g| g == "status:chk_unauthorized"));
        assert!(gets.iter().any(|g| g == "status:chk_rate_limited"));
        assert!(gets.iter().any(|g| g == "status:chk_running"));
        assert!(gets.iter().any(|g| g == "status:chk_mock_e2e"));
        assert!(gets.iter().any(|g| g == "result:chk_mock_e2e"));
        drop(gets);
        server.abort();
        drop(store);
        let _ = std::fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn grant_variants_populates_attributes_from_provider() {
        let mut vault = test_vault();
        let payload = json!({"items": ["CID_028_Athena_Commando_F_RenegadeRaider"]});
        let ids = extract_cosmetic_ids(&payload);
        let req = raw_request(payload, true, Some("44.10"), true);
        let outcome = apply_import_to_vault(&mut vault, ids, &req, |tid| {
            assert!(tid.starts_with("AthenaCharacter:"));
            vec![VariantSelection {
                channel: "Material".to_string(),
                active: "Checkered".to_string(),
                owned: vec!["Default".to_string(), "Checkered".to_string()],
            }]
        })
        .unwrap();
        assert_eq!(outcome.imported_count, 1);
        let item = vault.profiles["athena"]
            .items
            .values()
            .find(|i| i.template_id == "AthenaCharacter:CID_028_Athena_Commando_F_RenegadeRaider")
            .unwrap();
        assert_eq!(item.attributes["variants"][0]["channel"], "Material");
        assert_eq!(item.attributes["variants"][0]["active"], "Checkered");
        assert_eq!(item.attributes["variants"][0]["owned"][1], "Checkered");
    }
}
