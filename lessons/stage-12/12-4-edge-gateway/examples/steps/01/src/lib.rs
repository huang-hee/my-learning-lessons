use axum::{
    Json, Router,
    routing::{get, post},
};
use serde::Serialize;

#[derive(Clone, Default)]
pub struct AppState;

impl AppState {
    pub fn new() -> Self {
        Self
    }
}

#[derive(Serialize)]
struct Health {
    status: &'static str,
}

#[derive(Serialize)]
struct Echo {
    body: String,
}

pub fn app(_state: AppState) -> Router {
    Router::new()
        .route("/healthz", get(healthz))
        .route("/v1/echo", post(echo))
}

async fn healthz() -> Json<Health> {
    Json(Health { status: "ok" })
}

async fn echo(body: String) -> Json<Echo> {
    Json(Echo { body })
}
