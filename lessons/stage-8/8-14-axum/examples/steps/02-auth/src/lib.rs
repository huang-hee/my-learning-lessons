mod auth;
mod fixture;

pub use fixture::{AppState, POLICIES, Policy};

use axum::{
    Json, Router,
    extract::Path,
    http::StatusCode,
    middleware::from_fn_with_state,
    routing::{get, post},
};
use serde::Deserialize;
use serde_json::{Value, json};

pub fn app(state: AppState) -> Router {
    Router::new()
        .route("/lesson/libraries/{library_id}/preview", post(preview))
        .route("/v1/runs/{run_id}/events", get(events))
        .route_layer(from_fn_with_state(state.clone(), auth::require_bearer))
        .route("/healthz", get(health))
        .with_state(state)
}

async fn health() -> Json<Value> {
    Json(json!({ "status": "ok" }))
}

#[derive(Deserialize)]
struct Preview {
    document_id: String,
    version: String,
}

async fn preview(
    Path(library_id): Path<String>,
    Json(input): Json<Preview>,
) -> Result<Json<Policy>, StatusCode> {
    POLICIES
        .into_iter()
        .find(|policy| {
            policy.library_id == library_id
                && policy.document_id == input.document_id
                && policy.version == input.version
        })
        .map(Json)
        .ok_or(StatusCode::NOT_FOUND)
}

async fn events() -> StatusCode {
    StatusCode::NOT_IMPLEMENTED
}
