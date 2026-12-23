mod config;

use std::{
    future::{IntoFuture, pending},
    io, process,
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
    PolicyDecision, PolicyResult, RequestContext, RequestLimiter, RequestLimits,
    WebhookReplayGuard, check_content_length, check_origin, require_same_tenant, require_scope,
    unix_seconds, validate_identity,
};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tokio::{net::TcpListener, select, sync::oneshot, time::sleep};

use config::Config;

const WEBHOOK_TOLERANCE: Duration = Duration::from_secs(300);
const WEBHOOK_CACHE_CAPACITY: usize = 10_000;
/// 停机时留给在途请求的时间，和 Edge 的默认值相同。
const SHUTDOWN_TIMEOUT: Duration = Duration::from_secs(3);

#[derive(Clone)]
struct AppState {
    allowed_origins: Vec<String>,
    limits: RequestLimits,
    limiter: Arc<Mutex<RequestLimiter>>,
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
async fn main() {
    if let Err(error) = run().await {
        eprintln!("Policy Sidecar 启动失败：{error}");
        process::exit(1);
    }
}

async fn run() -> Result<(), String> {
    let config = Config::from_env()?;
    // 先登记信号再监听，端口一就绪就能正常停机
    let stop = stop_signal().map_err(|error| format!("登记停止信号出错，{error}"))?;
    let (host, port) = (config.host.clone(), config.port);
    let listener = TcpListener::bind((host.as_str(), port))
        .await
        .map_err(|error| format!("无法监听 POLICY_HOST={host}、POLICY_PORT={port}，{error}"))?;
    let address = listener
        .local_addr()
        .map_err(|error| format!("读取监听地址出错，{error}"))?;
    eprintln!("Policy sidecar listening on http://{address}");

    let (stopping, stopped) = oneshot::channel();
    let server = axum::serve(listener, router(config))
        .with_graceful_shutdown(async move {
            stop.await;
            let _ = stopping.send(());
        })
        .into_future();
    let expired = async {
        // 发送端丢弃说明服务已经结束，交给另一个分支返回
        if stopped.await.is_err() {
            pending::<()>().await;
        }
        sleep(SHUTDOWN_TIMEOUT).await;
    };
    select! {
        result = server => result.map_err(|error| format!("服务异常结束，{error}")),
        () = expired => Ok(()),
    }
}

fn router(config: Config) -> Router {
    let limits = RequestLimits::default();
    let state = AppState {
        allowed_origins: config.allowed_origins,
        limits,
        limiter: Arc::new(Mutex::new(RequestLimiter::new(config.rate_limits))),
        webhook_secret: config.webhook_secret.into(),
        webhook_replay_guard: Arc::new(Mutex::new(WebhookReplayGuard::new(
            WEBHOOK_TOLERANCE,
            WEBHOOK_CACHE_CAPACITY,
        ))),
    };
    Router::new()
        .route("/healthz", get(healthz))
        .route("/internal/policy/check", post(check))
        .route(
            "/internal/webhook/verify",
            post(verify_webhook).layer(DefaultBodyLimit::max(limits.max_body_bytes)),
        )
        .with_state(state)
}

#[cfg(unix)]
fn stop_signal() -> io::Result<impl Future<Output = ()>> {
    use tokio::signal::unix::{SignalKind, signal};
    let mut terminate = signal(SignalKind::terminate())?;
    let mut interrupt = signal(SignalKind::interrupt())?;
    Ok(async move {
        select! {
            _ = terminate.recv() => {}
            _ = interrupt.recv() => {}
        }
    })
}

#[cfg(windows)]
fn stop_signal() -> io::Result<impl Future<Output = ()>> {
    let mut interrupt = tokio::signal::windows::ctrl_c()?;
    Ok(async move {
        interrupt.recv().await;
    })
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
    // 先于限流：额度按租户和主体计数，身份无效时没有可以计入的对象
    let identity = validate_identity(&request.context);
    if !identity.is_allowed() {
        return respond(StatusCode::FORBIDDEN, identity, None, &request.context);
    }
    let now = unix_seconds();
    let rate = state
        .limiter
        .lock()
        .expect("限流器锁未中毒")
        .check_subject(&request.context, now);
    if !rate.allowed {
        return rate_limited(
            &request.context,
            "当前用户的请求超过限流上限",
            rate.retry_after_seconds,
        );
    }

    let result = evaluate(&state, &request);
    if !result.is_allowed() {
        let status = if result.code == "body_too_large" {
            StatusCode::PAYLOAD_TOO_LARGE
        } else {
            StatusCode::FORBIDDEN
        };
        return respond(status, result, None, &request.context);
    }

    let rate = state
        .limiter
        .lock()
        .expect("限流器锁未中毒")
        .check_tenant(&request.context, now);
    if !rate.allowed {
        return rate_limited(
            &request.context,
            "租户的请求超过限流上限",
            rate.retry_after_seconds,
        );
    }
    respond(StatusCode::OK, result, None, &request.context)
}

/// 依次检查权限、租户、来源和请求体大小，返回第一个拒绝原因。
fn evaluate(state: &AppState, request: &PolicyRequest) -> PolicyResult {
    let Some(scope) = required_scope(&request.operation) else {
        return PolicyResult::deny("operation_denied", "操作未注册策略");
    };
    [
        require_scope(&request.context, scope),
        require_same_tenant(&request.context, &request.resource.tenant_id),
        check_origin(request.request.origin.as_deref(), &state.allowed_origins),
        check_content_length(request.request.content_length, state.limits),
    ]
    .into_iter()
    .find(|result| !result.is_allowed())
    .unwrap_or(PolicyResult::allow())
}

fn rate_limited(
    context: &RequestContext,
    reason: &'static str,
    retry_after_seconds: Option<u64>,
) -> (StatusCode, Json<PolicyResponse>) {
    respond(
        StatusCode::TOO_MANY_REQUESTS,
        PolicyResult::deny("rate_limited", reason),
        retry_after_seconds,
        context,
    )
}

fn respond(
    status: StatusCode,
    result: PolicyResult,
    retry_after_seconds: Option<u64>,
    context: &RequestContext,
) -> (StatusCode, Json<PolicyResponse>) {
    let decision = if result.is_allowed() { "allow" } else { "deny" };
    (
        status,
        Json(PolicyResponse {
            decision,
            code: result.code,
            reason: result.reason,
            retry_after_seconds,
            audit: context.audit_fields(),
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
