use std::{
    env,
    net::SocketAddr,
    sync::{Arc, Mutex},
    time::Duration,
};

use axum::{
    Json, Router,
    extract::State,
    http::StatusCode,
    routing::{get, post},
};
use edge_policy_rust::{
    FixedWindowLimiter, PolicyDecision, RequestContext, RequestLimits, check_content_length,
    check_origin, require_same_tenant, require_scope, unix_seconds,
};
use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Clone)]
struct AppState {
    allowed_origins: Vec<String>,
    limits: RequestLimits,
    limiter: Arc<Mutex<FixedWindowLimiter>>,
    rate_limit: u32,
    rate_window: Duration,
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
    let state = AppState {
        allowed_origins,
        limits: RequestLimits::default(),
        limiter: Arc::new(Mutex::new(FixedWindowLimiter::default())),
        rate_limit,
        rate_window: Duration::from_secs(rate_window.max(1)),
    };
    let app = Router::new()
        .route("/healthz", get(healthz))
        .route("/internal/policy/check", post(check))
        .with_state(state);
    let address: SocketAddr = format!("{host}:{port}").parse()?;
    let listener = tokio::net::TcpListener::bind(address).await?;
    eprintln!("Policy sidecar listening on http://{address}");
    axum::serve(listener, app).await?;
    Ok(())
}

async fn healthz() -> Json<Value> {
    Json(serde_json::json!({"status": "ok"}))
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
