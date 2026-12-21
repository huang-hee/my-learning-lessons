use std::sync::{
    Arc,
    atomic::{AtomicU64, Ordering},
};

use axum::{
    Extension, Json, Router,
    extract::{Request, State},
    http::HeaderValue,
    middleware::{self, Next},
    response::Response,
    routing::{get, post},
};
use serde::Serialize;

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

async fn echo(Extension(RequestId(request_id)): Extension<RequestId>, body: String) -> Json<Echo> {
    Json(Echo { request_id, body })
}
