use std::sync::{
    Arc,
    atomic::{AtomicU64, Ordering},
};

use axum::{
    Extension, Json, Router,
    extract::{Request, State, rejection::StringRejection},
    http::{HeaderValue, StatusCode},
    middleware::{self, Next},
    response::Response,
    routing::{get, post},
};
use serde::Serialize;

mod error;
use error::GatewayError;

#[derive(Clone, Default)]
pub struct AppState {
    requests: Arc<AtomicU64>,
}

impl AppState {
    pub fn new() -> Self {
        Self::default()
    }
}

#[derive(Clone)]
struct RequestId(String);

#[derive(Serialize)]
struct Health {
    status: &'static str,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Echo {
    request_id: String,
    body: String,
}

pub fn app(state: AppState) -> Router {
    Router::new()
        .route("/healthz", get(healthz))
        .route("/v1/echo", post(echo))
        .fallback(not_found)
        .method_not_allowed_fallback(method_not_allowed)
        .layer(middleware::from_fn_with_state(state, with_request_id))
}

async fn with_request_id(
    State(state): State<AppState>,
    mut request: Request,
    next: Next,
) -> Response {
    let sequence = state.requests.fetch_add(1, Ordering::Relaxed) + 1;
    let request_id = format!("req-{sequence}");

    request
        .extensions_mut()
        .insert(RequestId(request_id.clone()));
    let mut response = next.run(request).await;
    let header = HeaderValue::from_str(&request_id).expect("请求 ID 只包含 ASCII 字符");
    response.headers_mut().insert("x-request-id", header);
    response
}

async fn healthz() -> Json<Health> {
    Json(Health { status: "ok" })
}

async fn echo(
    Extension(request_id): Extension<RequestId>,
    body: Result<String, StringRejection>,
) -> Result<Json<Echo>, GatewayError> {
    let body = body.map_err(|rejection| {
        GatewayError::invalid_request(
            rejection.status(),
            "请求体必须是可读取的 UTF-8 文本",
            request_id.clone(),
        )
    })?;
    Ok(Json(Echo {
        request_id: request_id.0,
        body,
    }))
}

async fn not_found(Extension(request_id): Extension<RequestId>) -> GatewayError {
    GatewayError::invalid_request(StatusCode::NOT_FOUND, "路径不存在", request_id)
}

async fn method_not_allowed(Extension(request_id): Extension<RequestId>) -> GatewayError {
    GatewayError::invalid_request(
        StatusCode::METHOD_NOT_ALLOWED,
        "此路径不支持该 HTTP 方法",
        request_id,
    )
}
