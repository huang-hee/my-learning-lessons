use std::{error::Error, sync::Arc};

use axum::{
    Extension, Json, Router,
    body::{Body, Bytes, to_bytes},
    extract::{Request, State},
    http::{HeaderMap, HeaderValue, Method, StatusCode, Uri, header},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::{any, get, post},
};
use http_body_util::LengthLimitError;
use serde_json::json;
use tokio::time::timeout;
use uuid::Uuid;

use crate::{
    auth::{AuthContext, AuthError, Authenticator, Identity, valid_tenant},
    bff::{BffClient, BffError, MAX_REQUEST_BYTES, REQUEST_BODY_TIMEOUT, idempotency_key},
    config::Config,
    jwks,
    policy::{EdgeContext, PolicyClient, PolicyError, PolicyTarget},
};

const MAX_KNOWLEDGE_REQUEST_BYTES: usize = 64 * 1024;
const TENANT_HEADER: &str = "x-stage12-tenant";

mod enterprise;

pub struct AppState {
    authenticator: Authenticator,
    policy: PolicyClient,
    bff: Option<BffClient>,
}

#[derive(Clone, Debug)]
struct RequestContext {
    request_id: String,
    traceparent: Option<String>,
}

impl AppState {
    pub fn new(config: Config) -> Self {
        Self {
            policy: PolicyClient::new(&config),
            bff: config.bff.clone().map(BffClient::new),
            authenticator: Authenticator::new(config),
        }
    }
}

pub fn router(state: Arc<AppState>) -> Router {
    let mut router = Router::new()
        .route("/healthz", get(healthz))
        .route("/v1/edge-context", get(edge_context))
        .route("/v1/tenants", get(tenants))
        .route("/v1/runs/preview", get(runs_preview));
    if state.bff.is_some() {
        router = router
            .route("/v1/workspaces", any(business))
            .route("/v1/agent-projects", any(business))
            .route("/v1/agent-projects/{project_id}/draft", any(business))
            .route("/v1/agent-projects/{project_id}/publish", any(business))
            .route("/v1/agent-projects/{project_id}/rollback", any(business))
            .route("/v1/sessions", any(business))
            .route("/v1/runs", any(business))
            .route("/v1/runs/{run_id}", any(business))
            .route("/v1/runs/{run_id}/events", any(business))
            .route("/v1/runs/{run_id}/cancel", any(business))
            .route("/v1/runs/{run_id}/approvals/{call_id}", any(business))
            .route("/v1/tickets", any(business))
            .route("/v1/knowledge/documents", any(business))
            .route("/v1/knowledge/documents/{source_id}", any(business))
            .route(
                "/v1/knowledge/documents/{source_id}/rollback",
                any(business),
            )
            .route("/v1/knowledge/search", any(business))
            .route("/v1/knowledge/plans", any(business))
            .route("/v1/tasks", any(business))
            .route("/v1/tasks/{run_id}", any(business))
            .route("/v1/tasks/{run_id}/events", any(business))
            .route("/v1/tasks/{run_id}/decision", any(business))
            .route("/v1/tasks/{run_id}/cancel", any(business))
            .route("/v1/tasks/{run_id}/retry", any(business))
            .route("/v1/enterprise", any(business))
            .route("/v1/enterprise/connect", any(business))
            .route("/v1/enterprise/receipts", any(business))
            .route("/v1/enterprise/receipts/{event_id}/replay", any(business))
            .route("/v1/desktop/notes", any(business))
            .route(enterprise::WEBHOOK_PATH, post(enterprise::webhook))
            .route("/v1/ws", any(websocket));
    }
    router
        .fallback(not_found)
        .method_not_allowed_fallback(method_not_allowed)
        .layer(middleware::from_fn_with_state(state.clone(), authenticate))
        .with_state(state)
}

async fn healthz() -> impl IntoResponse {
    Json(json!({"status": "ok"}))
}

async fn edge_context(
    Extension(auth): Extension<AuthContext>,
    Extension(request_context): Extension<RequestContext>,
) -> Json<serde_json::Value> {
    let mut response = serde_json::to_value(auth).expect("AuthContext 可序列化");
    let object = response.as_object_mut().expect("AuthContext 是对象");
    object.insert(
        "request_id".into(),
        serde_json::Value::String(request_context.request_id.clone()),
    );
    if let Some(traceparent) = request_context.traceparent.clone() {
        object.insert("traceparent".into(), serde_json::Value::String(traceparent));
    }
    Json(response)
}

async fn tenants(
    State(state): State<Arc<AppState>>,
    Extension(auth): Extension<AuthContext>,
    Extension(identity): Extension<Identity>,
    Extension(request_context): Extension<RequestContext>,
    method: Method,
    uri: Uri,
    headers: HeaderMap,
) -> Response {
    let auth = if method == Method::GET && !headers.contains_key(TENANT_HEADER) {
        identity.first_readable_context().unwrap_or(auth)
    } else {
        auth
    };
    let context = EdgeContext {
        request_id: request_context.request_id,
        traceparent: request_context.traceparent,
        subject_id: auth.subject,
        tenant_id: auth.tenant_id,
        scopes: auth.scopes,
        run_id: None,
        idempotency_key: None,
        credential_expires_at: None,
    };
    let target = PolicyTarget {
        operation: "runs.read",
        resource_type: "tenants",
        resource_id: "list",
    };
    match state
        .policy
        .check(&context, target, method, uri.path(), &headers)
        .await
    {
        Ok(()) => (
            [(header::CACHE_CONTROL, "no-store")],
            Json(json!({
                "tenants": identity.tenants().collect::<Vec<_>>(),
                "defaultTenantId": identity.default.tenant_id,
            })),
        )
            .into_response(),
        Err(error) => policy_error_response(error, &context.request_id),
    }
}

async fn runs_preview(
    State(state): State<Arc<AppState>>,
    Extension(auth): Extension<AuthContext>,
    Extension(request_context): Extension<RequestContext>,
    method: Method,
    uri: Uri,
    headers: HeaderMap,
) -> Response {
    let preview = EdgeContext {
        request_id: request_context.request_id,
        traceparent: request_context.traceparent,
        subject_id: auth.subject,
        tenant_id: auth.tenant_id,
        scopes: auth.scopes,
        run_id: None,
        idempotency_key: None,
        credential_expires_at: None,
    };
    match state
        .policy
        .check(
            &preview,
            PolicyTarget {
                operation: "runs.read",
                resource_type: "runs",
                resource_id: "preview",
            },
            method,
            uri.path(),
            &headers,
        )
        .await
    {
        Ok(()) => Json(preview).into_response(),
        Err(error) => policy_error_response(error, &preview.request_id),
    }
}

fn business_target<'a>(
    method: &Method,
    path: &'a str,
) -> Option<(PolicyTarget<'a>, Option<&'a str>)> {
    let segments: Vec<_> = path.split('/').skip(2).collect();
    let (operation, resource_type, resource_id, run_id) = match (method, segments.as_slice()) {
        (&Method::GET, ["workspaces"]) => ("runs.read", "workspaces", "list", None),
        (&Method::POST, ["workspaces"]) => ("runs.create", "workspaces", "create", None),
        (&Method::GET, ["agent-projects"]) => ("runs.read", "agent-projects", "list", None),
        (&Method::POST, ["agent-projects"]) => ("runs.create", "agent-projects", "create", None),
        (&Method::POST, ["agent-projects", id, "draft" | "publish" | "rollback"]) => {
            ("runs.create", "agent-projects", *id, None)
        }
        (&Method::GET, ["sessions"]) => ("runs.read", "sessions", "list", None),
        (&Method::POST, ["sessions"]) => ("runs.create", "sessions", "create", None),
        (&Method::GET, ["runs"]) => ("runs.read", "runs", "list", None),
        (&Method::POST, ["runs"]) => ("runs.create", "runs", "create", None),
        (&Method::GET, ["runs", run_id] | ["runs", run_id, "events"]) => {
            ("runs.read", "runs", *run_id, Some(*run_id))
        }
        (&Method::POST, ["runs", run_id, "cancel"]) => {
            ("runs.cancel", "runs", *run_id, Some(*run_id))
        }
        (&Method::POST, ["runs", run_id, "approvals", call_id]) => {
            ("approvals.decide", "approvals", *call_id, Some(*run_id))
        }
        (&Method::POST, ["tickets"]) => ("runs.read", "tickets", "issue", None),
        (&Method::GET, ["knowledge", "documents"]) => ("runs.read", "knowledge", "list", None),
        (&Method::POST, ["knowledge", "documents"]) => ("runs.create", "knowledge", "create", None),
        (&Method::GET, ["knowledge", "documents", source_id]) => {
            ("runs.read", "knowledge", *source_id, None)
        }
        (&Method::POST, ["knowledge", "documents", source_id, "rollback"]) => {
            ("runs.create", "knowledge", *source_id, None)
        }
        (&Method::POST, ["knowledge", operation @ ("search" | "plans")]) => {
            ("runs.read", "knowledge", *operation, None)
        }
        (&Method::GET, ["tasks"]) => ("runs.read", "tasks", "list", None),
        (&Method::POST, ["tasks"]) => ("runs.create", "tasks", "create", None),
        (&Method::GET, ["tasks", run_id] | ["tasks", run_id, "events"]) => {
            ("runs.read", "tasks", *run_id, Some(*run_id))
        }
        (&Method::POST, ["tasks", run_id, "decision"]) => {
            ("approvals.decide", "tasks", *run_id, Some(*run_id))
        }
        (&Method::POST, ["tasks", run_id, "cancel"]) => {
            ("runs.cancel", "tasks", *run_id, Some(*run_id))
        }
        (&Method::POST, ["tasks", run_id, "retry"]) => {
            ("runs.create", "tasks", *run_id, Some(*run_id))
        }
        (&Method::GET, ["enterprise"]) => ("runs.read", "enterprise", "overview", None),
        (&Method::POST, ["enterprise", "connect"]) => {
            ("runs.create", "enterprise", "connect", None)
        }
        (&Method::POST, ["enterprise", "receipts"]) => {
            ("runs.create", "enterprise", "receipts", None)
        }
        (&Method::POST, ["enterprise", "receipts", event_id, "replay"]) => {
            ("approvals.decide", "enterprise", *event_id, None)
        }
        (&Method::GET, ["desktop", "notes"]) => ("runs.read", "desktop", "notes", None),
        (&Method::POST, ["desktop", "notes"]) => ("runs.create", "desktop", "notes", None),
        _ => return None,
    };
    Some((
        PolicyTarget {
            operation,
            resource_type,
            resource_id,
        },
        run_id,
    ))
}

fn valid_path_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 128
        && id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_'))
}

async fn business(
    State(state): State<Arc<AppState>>,
    Extension(auth): Extension<AuthContext>,
    Extension(request_context): Extension<RequestContext>,
    request: Request,
) -> Response {
    let (parts, body) = request.into_parts();
    let Some((target, run_id)) = business_target(&parts.method, parts.uri.path()) else {
        return method_not_allowed(Extension(request_context)).await;
    };
    let request_id = &request_context.request_id;
    if !valid_path_id(target.resource_id) || run_id.is_some_and(|id| !valid_path_id(id)) {
        return bff_error_response(BffError::InvalidRequest, request_id);
    }
    let is_enterprise = target.resource_type == "enterprise";
    let is_desktop = target.resource_type == "desktop";
    let max_request_bytes = if parts.uri.path().starts_with("/v1/knowledge/") {
        MAX_KNOWLEDGE_REQUEST_BYTES
    } else if is_enterprise {
        enterprise::MAX_REQUEST_BYTES
    } else {
        MAX_REQUEST_BYTES
    };
    let idempotency_key = match idempotency_key(&parts.headers) {
        Ok(key) => key.map(str::to_owned),
        Err(error) => return bff_error_response(error, request_id),
    };
    if is_enterprise
        && (enterprise::has_internal_headers(&parts.headers)
            || (parts.method == Method::POST && parts.uri.query().is_some()))
    {
        return bff_error_response(BffError::InvalidRequest, request_id);
    }
    if is_enterprise || is_desktop || target.resource_type == "tasks" {
        if !auth.scopes.iter().any(|scope| scope == "runs:read") {
            return policy_error_response(
                PolicyError::Denied("insufficient_scope".into()),
                request_id,
            );
        }
        let needs_key =
            target.operation == "runs.create" || (is_enterprise && parts.method == Method::POST);
        if needs_key && idempotency_key.is_none() {
            return error_response(
                StatusCode::BAD_REQUEST,
                "invalid_request",
                "必须提供 Idempotency-Key 请求头",
                request_id,
                false,
                None,
            );
        }
    }
    if ((is_enterprise && target.operation == "approvals.decide")
        || (is_desktop && parts.method == Method::POST))
        && !auth.scopes.iter().any(|scope| scope == "runs:write")
    {
        return policy_error_response(PolicyError::Denied("insufficient_scope".into()), request_id);
    }
    let context = EdgeContext {
        request_id: request_context.request_id.clone(),
        traceparent: request_context.traceparent,
        subject_id: auth.subject,
        tenant_id: auth.tenant_id,
        scopes: auth.scopes,
        run_id: run_id.map(str::to_owned),
        idempotency_key,
        credential_expires_at: auth.expires_at,
    };
    if let Err(error) = state
        .policy
        .check(
            &context,
            target,
            parts.method.clone(),
            parts.uri.path(),
            &parts.headers,
        )
        .await
    {
        return policy_error_response(error, request_id);
    }
    let body = match read_request_body(body, max_request_bytes, request_id).await {
        Ok(body) => body,
        Err(response) => return response,
    };
    let bff = state.bff.as_ref().expect("BFF 已配置时才注册业务路由");
    match bff
        .forward(parts.method, &parts.uri, &parts.headers, &context, body)
        .await
    {
        Ok(response) => response,
        Err(error) => bff_error_response(error, request_id),
    }
}

async fn read_request_body(body: Body, limit: usize, request_id: &str) -> Result<Bytes, Response> {
    match timeout(REQUEST_BODY_TIMEOUT, to_bytes(body, limit)).await {
        Ok(Ok(body)) => Ok(body),
        Ok(Err(error))
            if error
                .source()
                .is_some_and(|error| error.is::<LengthLimitError>()) =>
        {
            Err(payload_too_large(request_id))
        }
        Ok(Err(_)) => Err(bff_error_response(BffError::InvalidRequest, request_id)),
        Err(_) => Err(error_response(
            StatusCode::REQUEST_TIMEOUT,
            "timeout",
            "读取请求体超时",
            request_id,
            true,
            None,
        )),
    }
}

fn payload_too_large(request_id: &str) -> Response {
    error_response(
        StatusCode::PAYLOAD_TOO_LARGE,
        "invalid_request",
        "请求体超过大小限制",
        request_id,
        false,
        None,
    )
}

async fn websocket(
    State(state): State<Arc<AppState>>,
    Extension(context): Extension<RequestContext>,
    request: Request,
) -> Response {
    if request.method() != Method::GET {
        return method_not_allowed(Extension(context)).await;
    }
    let bff = state.bff.as_ref().expect("BFF 已配置时才注册 WS 路由");
    match bff.upgrade(request, &context.request_id).await {
        Ok(response) => response,
        Err(error) => bff_error_response(error, &context.request_id),
    }
}

async fn authenticate(
    State(state): State<Arc<AppState>>,
    mut request: axum::extract::Request,
    next: Next,
) -> Response {
    let is_webhook = state.bff.is_some()
        && request.method() == Method::POST
        && request.uri().path() == enterprise::WEBHOOK_PATH;
    let incoming_request_id = request
        .headers()
        .get("x-request-id")
        .and_then(|value| value.to_str().ok())
        .filter(|value| !value.trim().is_empty() && value.len() <= 128)
        .map(str::to_owned);
    let request_id = if is_webhook {
        Uuid::new_v4().to_string()
    } else {
        incoming_request_id.unwrap_or_else(|| Uuid::new_v4().to_string())
    };
    let incoming_traceparent = request
        .headers()
        .get("traceparent")
        .and_then(|value| value.to_str().ok())
        .filter(|value| !value.trim().is_empty() && value.len() <= 512)
        .map(str::to_owned);
    let traceparent = if is_webhook {
        None
    } else {
        incoming_traceparent
    };
    request.extensions_mut().insert(RequestContext {
        request_id: request_id.clone(),
        traceparent: traceparent.clone(),
    });

    let is_ticket_handshake =
        state.bff.is_some() && request.method() == Method::GET && request.uri().path() == "/v1/ws";
    let mut response = if request.uri().path() == "/healthz" || is_ticket_handshake || is_webhook {
        next.run(request).await
    } else {
        match state.authenticator.authenticate(request.headers()).await {
            Ok(identity) => match select_tenant(&identity, request.headers(), &request_id) {
                Ok(context) => {
                    request.extensions_mut().insert(context);
                    if request.uri().path() == "/v1/tenants" {
                        request.extensions_mut().insert(identity);
                    }
                    next.run(request).await
                }
                Err(response) => *response,
            },
            Err(error) => auth_error_response(error, &request_id),
        }
    };

    response.headers_mut().insert(
        "x-request-id",
        request_id
            .parse()
            .expect("request id must be a valid header"),
    );
    if let Some(traceparent) = traceparent {
        response.headers_mut().insert(
            "traceparent",
            traceparent
                .parse()
                .expect("traceparent must be a valid header"),
        );
    }
    if !is_webhook && response.status() == StatusCode::UNAUTHORIZED {
        response.headers_mut().insert(
            header::WWW_AUTHENTICATE,
            "Bearer".parse().expect("合法响应头"),
        );
    }
    response
}

fn select_tenant(
    identity: &Identity,
    headers: &HeaderMap,
    request_id: &str,
) -> Result<AuthContext, Box<Response>> {
    let mut values = headers.get_all(TENANT_HEADER).iter();
    let Some(value) = values.next() else {
        return Ok(identity.default.clone());
    };
    let selected = value.to_str().ok().filter(|value| valid_tenant(value));
    let Some(tenant) = selected.filter(|_| values.next().is_none()) else {
        return Err(Box::new(bff_error_response(
            BffError::InvalidRequest,
            request_id,
        )));
    };
    identity.context_for(Some(tenant)).ok_or_else(|| {
        Box::new(policy_error_response(
            PolicyError::Denied("tenant_not_allowed".into()),
            request_id,
        ))
    })
}

fn auth_error_response(error: AuthError, request_id: &str) -> Response {
    match error {
        AuthError::Unauthorized => error_response(
            StatusCode::UNAUTHORIZED,
            "unauthorized",
            "缺少或错误的 Bearer 凭据",
            request_id,
            false,
            None,
        ),
        AuthError::IdentityUnavailable => {
            let mut response = error_response(
                StatusCode::SERVICE_UNAVAILABLE,
                "upstream_unavailable",
                "身份服务暂不可用，无法核对凭据",
                request_id,
                true,
                None,
            );
            response.headers_mut().insert(
                header::RETRY_AFTER,
                HeaderValue::from(jwks::FAILURE_BACKOFF.as_secs()),
            );
            response
        }
    }
}

fn bff_error_response(error: BffError, request_id: &str) -> Response {
    let (status, code, message, retryable) = match error {
        BffError::InvalidRequest => (
            StatusCode::BAD_REQUEST,
            "invalid_request",
            "请求路径、请求头或请求体无效",
            false,
        ),
        BffError::Timeout => (StatusCode::GATEWAY_TIMEOUT, "timeout", "BFF 响应超时", true),
        BffError::Unavailable => (
            StatusCode::SERVICE_UNAVAILABLE,
            "upstream_unavailable",
            "BFF 暂不可用",
            true,
        ),
    };
    error_response(status, code, message, request_id, retryable, None)
}

async fn not_found(Extension(context): Extension<RequestContext>) -> Response {
    error_response(
        StatusCode::NOT_FOUND,
        "not_found",
        "资源不存在",
        &context.request_id,
        false,
        None,
    )
}

async fn method_not_allowed(Extension(context): Extension<RequestContext>) -> Response {
    error_response(
        StatusCode::METHOD_NOT_ALLOWED,
        "invalid_request",
        "资源不支持此 HTTP 方法",
        &context.request_id,
        false,
        None,
    )
}

fn policy_error_response(error: PolicyError, request_id: &str) -> Response {
    let (status, code, message, retryable, policy_code) = match &error {
        PolicyError::InvalidMetadata => (
            StatusCode::BAD_REQUEST,
            "invalid_request",
            "Origin 或 Content-Length 请求头无效",
            false,
            None,
        ),
        PolicyError::Denied(code) => (
            StatusCode::FORBIDDEN,
            "policy_denied",
            "策略拒绝请求",
            false,
            Some(code.as_str()),
        ),
        PolicyError::BodyTooLarge(code) => (
            StatusCode::PAYLOAD_TOO_LARGE,
            "invalid_request",
            "请求体超过大小限制",
            false,
            Some(code.as_str()),
        ),
        PolicyError::RateLimited(_) => (
            StatusCode::TOO_MANY_REQUESTS,
            "rate_limited",
            "请求超过限流上限",
            true,
            None,
        ),
        PolicyError::Unavailable => (
            StatusCode::SERVICE_UNAVAILABLE,
            "upstream_unavailable",
            "策略服务暂不可用",
            true,
            None,
        ),
        PolicyError::Timeout => (
            StatusCode::GATEWAY_TIMEOUT,
            "timeout",
            "策略服务响应超时",
            true,
            None,
        ),
    };
    let mut response = error_response(status, code, message, request_id, retryable, policy_code);
    if let PolicyError::RateLimited(seconds) = error {
        response.headers_mut().insert(
            header::RETRY_AFTER,
            seconds.to_string().parse().expect("合法的秒数响应头"),
        );
    }
    response
}

fn error_response(
    status: StatusCode,
    code: &str,
    message: &str,
    request_id: &str,
    retryable: bool,
    policy_code: Option<&str>,
) -> Response {
    let mut error = json!({
        "code": code,
        "message": message,
        "requestId": request_id,
        "retryable": retryable,
    });
    if let Some(policy_code) = policy_code {
        error["details"] = json!({"policyCode": policy_code});
    }
    (status, Json(json!({"error": error}))).into_response()
}

#[cfg(test)]
mod desktop_tests;

#[cfg(test)]
mod knowledge_tests;

#[cfg(test)]
mod task_tests;

#[cfg(test)]
mod tests {
    use axum::{body::Body, http::Request};
    use http_body_util::BodyExt;
    use tower::util::ServiceExt;

    use super::*;

    pub(super) fn test_config(bff: Option<crate::config::BffConfig>) -> Config {
        Config {
            host: "127.0.0.1".into(),
            port: 4070,
            api_key_hashes: [crate::config::sha256("demo-key")].into_iter().collect(),
            demo_key_hash: None,
            serve_limits: crate::config::DEFAULT_SERVE_LIMITS,
            oidc: None,
            policy_url: None,
            policy_timeout: crate::config::DEFAULT_POLICY_TIMEOUT,
            policy_max_in_flight: crate::config::DEFAULT_POLICY_MAX_IN_FLIGHT,
            bff,
        }
    }

    fn app(bff: Option<crate::config::BffConfig>) -> Router {
        router(Arc::new(AppState::new(test_config(bff))))
    }

    #[tokio::test]
    async fn healthz_is_public() {
        let response = app(None)
            .oneshot(
                Request::builder()
                    .uri("/healthz")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();

        assert_eq!(response.status(), StatusCode::OK);
        assert!(response.headers().contains_key("x-request-id"));
    }

    #[tokio::test]
    async fn protected_route_returns_request_id_and_www_authenticate() {
        let response = app(None)
            .oneshot(
                Request::builder()
                    .uri("/v1/edge-context")
                    .header("x-request-id", "req-test")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        let status = response.status();
        let headers = response.headers().clone();
        let body = response.into_body().collect().await.unwrap().to_bytes();

        assert_eq!(status, StatusCode::UNAUTHORIZED);
        assert_eq!(headers["x-request-id"], "req-test");
        assert_eq!(headers[header::WWW_AUTHENTICATE], "Bearer");
        assert!(
            String::from_utf8(body.to_vec())
                .unwrap()
                .contains("unauthorized")
        );
    }

    async fn create_run_with_keys(keys: &[&[u8]]) -> Response {
        let app = app(Some(crate::config::BffConfig {
            url: "http://127.0.0.1:4072".parse().unwrap(),
            token: "test-internal-key".parse().unwrap(),
        }));
        let mut request = Request::post("/v1/runs")
            .header(header::AUTHORIZATION, "Bearer demo-key")
            .header("x-request-id", "req-idempotency")
            .body(Body::empty())
            .unwrap();
        for key in keys {
            request.headers_mut().append(
                "idempotency-key",
                axum::http::HeaderValue::from_bytes(key).unwrap(),
            );
        }
        app.oneshot(request).await.unwrap()
    }

    #[tokio::test]
    async fn invalid_idempotency_keys_return_bad_request_before_policy() {
        let over_limit = [b'a'; 256];
        for keys in [
            [&over_limit[..]].as_slice(),
            [b"".as_slice()].as_slice(),
            [b" \t ".as_slice()].as_slice(),
            [b"first\tsecond".as_slice()].as_slice(),
            [b"\xff".as_slice()].as_slice(),
            [b"first".as_slice(), b"second".as_slice()].as_slice(),
        ] {
            let response = create_run_with_keys(keys).await;
            assert_eq!(response.status(), StatusCode::BAD_REQUEST);
            assert_eq!(response.headers()["x-request-id"], "req-idempotency");
            let body = response.into_body().collect().await.unwrap().to_bytes();
            let body: serde_json::Value = serde_json::from_slice(&body).unwrap();
            assert_eq!(body["error"]["code"], "invalid_request");
            assert_eq!(body["error"]["requestId"], "req-idempotency");
        }
    }

    #[tokio::test]
    async fn idempotency_key_at_limit_proceeds_to_policy() {
        let at_limit = [b'a'; 255];
        let response = create_run_with_keys(&[&at_limit]).await;
        // 测试路由未配置策略服务，校验通过后才会返回 503。
        assert_eq!(response.status(), StatusCode::SERVICE_UNAVAILABLE);
    }
}
