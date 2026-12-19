mod fixture;

pub use fixture::{AppState, POLICIES, Policy};

use axum::{Router, http::StatusCode, routing::get};

pub fn app(state: AppState) -> Router {
    Router::new()
        .route("/healthz", get(|| async { StatusCode::NOT_IMPLEMENTED }))
        .with_state(state)
}
