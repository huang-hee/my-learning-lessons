use axum::{extract::State, http::{HeaderValue, StatusCode}, response::IntoResponse, routing::{get, post}, Json, Router};
use serde::Serialize;
use std::sync::{atomic::{AtomicU64, Ordering}, Arc};

#[derive(Clone)]
pub struct AppState { requests: Arc<AtomicU64> }
impl AppState { pub fn new() -> Self { Self { requests: Arc::new(AtomicU64::new(0)) } } }
#[derive(Serialize)] struct Health { status: &'static str }
#[derive(Serialize)] struct Echo { request_id: String, body: String }

pub fn app(state: AppState) -> Router {
    Router::new()
        .route("/healthz", get(healthz))
        .route("/v1/echo", post(echo))
        .with_state(state)
}
async fn healthz() -> impl IntoResponse { Json(Health { status: "ok" }) }
async fn echo(State(state): State<AppState>, body: String) -> impl IntoResponse {
    let sequence = state.requests.fetch_add(1, Ordering::SeqCst) + 1;
    let mut response = Json(Echo { request_id: format!("req-{sequence}"), body }).into_response();
    response.headers_mut().insert("x-request-id", HeaderValue::from_str(&format!("req-{sequence}")).unwrap());
    response
}
pub fn not_found_status() -> StatusCode { StatusCode::NOT_FOUND }
