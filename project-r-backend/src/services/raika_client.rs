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
    /// A payload that contains cosmetics (direct check response or completed check result).
    Import(Value),
    /// Raika requires Epic OAuth authorization for this check.
    PendingAuth {
        check_id: String,
        auth_url: Option<String>,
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
                "Raika check or resource was not found (404 Not Found).".to_string(),
            ),
            409 => (
                StatusCode::CONFLICT,
                "raika_conflict",
                "Raika API reported a conflicting request (409 Conflict). Try again after the active check finishes.".to_string(),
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

    /// Query Raika for a check. Supports direct checkout payloads and the
    /// OAuth check flow (`POST /v1/checks` -> poll `GET /v1/checks/{id}`).
    pub async fn lookup(
        &self,
        query: &str,
        authorization_code: Option<&str>,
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
        if query.is_empty() && auth_code.is_none() {
            return Err(RaikaClientError::new(
                StatusCode::BAD_REQUEST,
                "raika_bad_request",
                "Provide an account ID, username, check ID, or Epic authorization code.",
            ));
        }

        // A check ID can be supplied directly (chk_...) after the browser auth step.
        if query.starts_with("chk_") {
            return self.resolve_check_id(query).await;
        }
        if let Some(code) = auth_code {
            if code.starts_with("chk_") {
                return self.resolve_check_id(code).await;
            }
        }

        let mut body = json!({
            "sections": ["account", "locker", "styles", "vbucks", "title"],
            "query": query,
        });
        if let Some(code) = auth_code {
            body["authorization_code"] = json!(code);
        }

        let mut builder = self.http.post(self.checks_url()).json(&body);
        builder = self.attach_auth(builder, &key);
        let created = self.send_json(builder, "check creation").await?;

        let status = created["status"].as_str().unwrap_or("").trim().to_ascii_lowercase();
        let check_id = created["id"].as_str().unwrap_or("").trim().to_string();
        let auth_url = created["auth_url"].as_str().map(str::to_string);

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

        if auth_url.is_some() || check_id.starts_with("chk_") || !status.is_empty() {
            return Ok(RaikaLookupOutcome::PendingAuth {
                check_id,
                auth_url,
                status: if status.is_empty() {
                    "waiting_auth".to_string()
                } else {
                    status
                },
            });
        }

        Ok(RaikaLookupOutcome::Import(created))
    }

    async fn resolve_check_id(&self, check_id: &str) -> Result<RaikaLookupOutcome, RaikaClientError> {
        let key = self.api_key().ok_or_else(|| {
            RaikaClientError::new(
                StatusCode::SERVICE_UNAVAILABLE,
                "raika_not_configured",
                "RAIKA_API_KEY is not configured on this server",
            )
        })?;
        let check_id = check_id.trim();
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

        if matches!(status.as_str(), "failed" | "expired" | "cancelled" | "canceled") {
            return Err(RaikaClientError::new(
                StatusCode::UNPROCESSABLE_ENTITY,
                "raika_check_failed",
                format!("Raika check {check_id} ended with status {status}."),
            ));
        }

        if status == "completed" || status == "success" || status_body.get("result").is_some() {
            let result_url = format!("{base}/{check_id}/result");
            let mut builder = self.http.get(&result_url);
            builder = self.attach_auth(builder, &key);
            match self.send_json(builder, "check result").await {
                Ok(result) => return Ok(RaikaLookupOutcome::Import(result)),
                Err(err) if err.code == "raika_not_found" => {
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
            status: if status.is_empty() {
                "waiting_auth".to_string()
            } else {
                status
            },
        })
    }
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

#[cfg(test)]
mod tests {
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
    async fn sends_both_auth_headers_and_maps_success_and_pending() {
        let mock = MockState {
            post_status: 200,
            post_body: json!({"data": {"locker": {"outfits": ["CID_028_Athena_Commando_F"]}}}),
            ..Default::default()
        };
        let (base, handle) = start_mock(mock.clone()).await;
        let cfg = test_config(&base, Some("test-key"));
        let client = RaikaApiClient::new(cfg, build_raika_http_client());
        let out = client.lookup("lookup-user", Some("auth-code-1")).await.unwrap();
        assert!(matches!(out, RaikaLookupOutcome::Import(_)));
        let posts = mock.posts.lock().unwrap();
        assert_eq!(posts.len(), 1);
        let (body, headers) = &posts[0];
        assert_eq!(body["query"], "lookup-user");
        assert_eq!(body["authorization_code"], "auth-code-1");
        assert_eq!(headers.get(header::AUTHORIZATION).unwrap(), "Bearer test-key");
        assert_eq!(headers.get("x-api-key").unwrap(), "test-key");
        drop(posts);
        handle.abort();

        let mock2 = MockState {
            post_status: 201,
            post_body: json!({
                "id": "chk_mock_1",
                "status": "waiting_auth",
                "auth_url": "https://example.test/auth/chk_mock_1",
                "auth_expires_at": "2027-01-01T00:15:00Z",
                "status_url": "/v1/checks/chk_mock_1"
            }),
            ..Default::default()
        };
        let (base2, handle2) = start_mock(mock2).await;
        let client2 = RaikaApiClient::new(test_config(&base2, Some("test-key")), build_raika_http_client());
        let out2 = client2.lookup("lookup-user", None).await.unwrap();
        match out2 {
            RaikaLookupOutcome::PendingAuth { check_id, auth_url, status } => {
                assert_eq!(check_id, "chk_mock_1");
                assert_eq!(auth_url.as_deref(), Some("https://example.test/auth/chk_mock_1"));
                assert_eq!(status, "waiting_auth");
            }
            other => panic!("unexpected outcome: {other:?}"),
        }
        handle2.abort();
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
            let err = client.lookup("lookup-user", None).await.unwrap_err();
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
        let _ = client.lookup("user", None).await.unwrap();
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
