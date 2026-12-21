use axum::Router;

#[derive(Clone, Default)]
pub struct AppState;

impl AppState {
    pub fn new() -> Self {
        Self
    }
}

pub fn app(_state: AppState) -> Router {
    Router::new()
}
