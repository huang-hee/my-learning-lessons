use std::{
    env,
    net::SocketAddr,
    sync::{Arc, Mutex},
    time::Duration,
};

use axum::{
    Json, Router,
    body::Bytes,
    extract::{DefaultBodyLimit, State},
    http::{HeaderMap, StatusCode},
    routing::{get, post},
};
use edge_policy_rust::{
    FixedWindowLimiter, PolicyDecision, RequestContext, RequestLimits, WebhookReplayGuard,
    check_content_length, check_origin, require_same_tenant, require_scope, unix_seconds,
};
use serde::{Deserialize, Serialize};
use serde_json::Value;

const WEBHOOK_TOLERANCE: Duration = Duration::from_secs(300);
const WEBHOOK_CACHE_CAPACITY: usize = 10_000;

#[derive(Clone)]
struct AppState {
    allowed_origins: Vec<String>,
    limits: RequestLimits,
    limiter: Arc<Mutex<FixedWindowLimiter>>,
    rate_limit: u32,
    rate_window: Duration,
    webhook_secret: Arc<[u8]>,
    webhook_replay_guard: Arc<Mutex<WebhookReplayGuard>>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct PolicyRequest {
    operation: String,
    resource: Resource,
    context: RequestContext,
    request: RequestMetadata,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Resource {
    tenant_id: String,
    #[allow(dead_code)]
    r#type: String,
    #[allow(dead_code)]
    id: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RequestMetadata {
    #[allow(dead_code)]
    method: String,
    #[allow(dead_code)]
    path: String,
    content_length: Option<u64>,
    origin: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct PolicyResponse {
    decision: &'static str,
    code: &'static str,
    reason: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    retry_after_seconds: Option<u64>,
    audit: Value,
}

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let host = env::var("POLICY_HOST").unwrap_or_else(|_| "127.0.0.1".into());
    let port = env::var("POLICY_PORT")
        .unwrap_or_else(|_| "4071".into())
        .parse::<u16>()?;
    let allowed_origins = env::var("ALLOWED_ORIGINS")
        .unwrap_or_default()
        .split(',')
        .map(str::trim)
        .filter(|origin| !origin.is_empty())
        .map(str::to_owned)
        .collect();
    let rate_limit = env::var("POLICY_RATE_LIMIT")
        .unwrap_or_else(|_| "60".into())
        .parse::<u32>()?;
    let rate_window = env::var("POLICY_RATE_WINDOW_SECONDS")
        .unwrap_or_else(|_| "60".into())
        .parse::<u64>()?;
    let limits = RequestLimits::default();
    let state = AppState {
        allowed_origins,
        limits,
        limiter: Arc::new(Mutex::new(FixedWindowLimiter::default())),
        rate_limit,
        rate_window: Duration::from_secs(rate_window.max(1)),
        webhook_secret: env::var("POLICY_WEBHOOK_SECRET")
            .unwrap_or_default()
            .into_bytes()
            .into(),
        webhook_replay_guard: Arc::new(Mutex::new(WebhookReplayGuard::new(
            WEBHOOK_TOLERANCE,
            WEBHOOK_CACHE_CAPACITY,
        ))),
    };
    let app = Router::new()
        .route("/healthz", get(healthz))
        .route("/internal/policy/check", post(check))
        .route(
            "/internal/webhook/verify",
            post(verify_webhook).layer(DefaultBodyLimit::max(limits.max_body_bytes)),
        )
        .with_state(state);
    let address: SocketAddr = format!("{host}:{port}").parse()?;
    let listener = tokio::net::TcpListener::bind(address).await?;
    eprintln!(
        "Policy sidecar listening on http://{}",
        listener.local_addr()?
    );
    axum::serve(listener, app).await?;
    Ok(())
}

async fn healthz() -> Json<Value> {
    Json(serde_json::json!({"status": "ok"}))
}

async fn verify_webhook(
    State(state): State<AppState>,
    headers: HeaderMap,
    body: Bytes,
) -> StatusCode {
    let Some(timestamp) = single_header(&headers, "x-webhook-timestamp") else {
        return StatusCode::UNAUTHORIZED;
    };
    let Ok(timestamp_seconds) = timestamp.parse::<u64>() else {
        return StatusCode::UNAUTHORIZED;
    };
    if timestamp != timestamp_seconds.to_string() {
        return StatusCode::UNAUTHORIZED;
    }
    let Some(signature) = single_header(&headers, "x-webhook-signature") else {
        return StatusCode::UNAUTHORIZED;
    };
    let Ok(mut replay_guard) = state.webhook_replay_guard.lock() else {
        return StatusCode::SERVICE_UNAVAILABLE;
    };
    let result = replay_guard.verify(
        &state.webhook_secret,
        timestamp_seconds,
        &body,
        signature,
        unix_seconds(),
    );
    match result.decision {
        PolicyDecision::Allow => StatusCode::OK,
        PolicyDecision::Deny if result.code == "signature_replayed" => StatusCode::CONFLICT,
        PolicyDecision::Deny if result.code == "signature_cache_full" => {
            StatusCode::SERVICE_UNAVAILABLE
        }
        PolicyDecision::Deny => StatusCode::UNAUTHORIZED,
    }
}

fn single_header<'a>(headers: &'a HeaderMap, name: &str) -> Option<&'a str> {
    let values = headers.get_all(name);
    let mut values = values.iter();
    let value = values.next()?.to_str().ok()?;
    values.next().is_none().then_some(value)
}

async fn check(
    State(state): State<AppState>,
    Json(request): Json<PolicyRequest>,
) -> (StatusCode, Json<PolicyResponse>) {
    let rate = state.limiter.lock().expect("限流器锁未中毒").check(
        &request.context.tenant_id,
        unix_seconds(),
        state.rate_limit,
        state.rate_window,
    );
    if !rate.allowed {
        return (
            StatusCode::TOO_MANY_REQUESTS,
            Json(PolicyResponse {
                decision: "deny",
                code: "rate_limited",
                reason: "请求超过限流上限",
                retry_after_seconds: rate.retry_after_seconds,
                audit: request.context.audit_fields(),
            }),
        );
    }

    let result = match required_scope(&request.operation) {
        Some(scope) => require_scope(&request.context, scope),
        None => edge_policy_rust::PolicyResult::deny("operation_denied", "操作未注册策略"),
    };
    let result = if result.is_allowed() {
        require_same_tenant(&request.context, &request.resource.tenant_id)
    } else {
        result
    };
    let result = if result.is_allowed() {
        check_origin(request.request.origin.as_deref(), &state.allowed_origins)
    } else {
        result
    };
    let result = if result.is_allowed() {
        check_content_length(request.request.content_length, state.limits)
    } else {
        result
    };
    let status = match result.decision {
        PolicyDecision::Allow => StatusCode::OK,
        PolicyDecision::Deny if result.code == "body_too_large" => StatusCode::PAYLOAD_TOO_LARGE,
        PolicyDecision::Deny if result.code == "insufficient_scope" => StatusCode::FORBIDDEN,
        PolicyDecision::Deny => StatusCode::FORBIDDEN,
    };
    let decision = if result.is_allowed() { "allow" } else { "deny" };
    (
        status,
        Json(PolicyResponse {
            decision,
            code: result.code,
            reason: result.reason,
            retry_after_seconds: None,
            audit: request.context.audit_fields(),
        }),
    )
}

fn required_scope(operation: &str) -> Option<&'static str> {
    match operation {
        "runs.create" => Some("runs:write"),
        "runs.read" => Some("runs:read"),
        "runs.cancel" => Some("runs:write"),
        "approvals.decide" => Some("approvals:write"),
        _ => None,
    }
}
