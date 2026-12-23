mod auth;
mod error;
mod events;
mod fixture;
mod preview;
mod track;

pub use fixture::{
    Access, AppState, ErrorDetail, POLICIES, Passages, Policy, SourceError, new_request_id,
};

use std::{io, time::Duration};

use axum::{
    Json, Router,
    extract::DefaultBodyLimit,
    middleware::from_fn_with_state,
    routing::{get, post},
};
use serde_json::{Value, json};
use tokio::{net::TcpListener, sync::oneshot, time::sleep};

use error::ApiError;

/// 请求体最多 16 KiB，预览用不到更多。
pub const MAX_BODY_BYTES: usize = 16 * 1024;

pub fn app(state: AppState) -> Router {
    Router::new()
        .route(
            "/lesson/libraries/{library_id}/preview",
            post(preview::preview),
        )
        .route("/v1/runs/{run_id}/events", get(events::events))
        .route_layer(from_fn_with_state(state.clone(), auth::require_bearer))
        .route("/healthz", get(health))
        .fallback(not_found)
        .method_not_allowed_fallback(not_found)
        .layer(DefaultBodyLimit::max(MAX_BODY_BYTES))
        .layer(from_fn_with_state(state.clone(), track::track))
        .with_state(state)
}

async fn health() -> Json<Value> {
    Json(json!({ "status": "ok" }))
}

async fn not_found() -> ApiError {
    ApiError::NotFound
}

/// 一直服务到 stop 完成。之后不再接受新连接，最多再等 grace 让在途的响应发完。
pub async fn serve(
    listener: TcpListener,
    state: AppState,
    stop: impl Future<Output = ()> + Send + 'static,
    grace: Duration,
) -> io::Result<()> {
    let (stopping, stopped) = oneshot::channel();
    let server = axum::serve(listener, app(state)).with_graceful_shutdown(async move {
        stop.await;
        let _ = stopping.send(());
    });
    let deadline = async {
        // 收到停机信号才开始计时。
        let _ = stopped.await;
        sleep(grace).await;
    };
    tokio::select! {
        result = server.into_future() => result,
        () = deadline => Ok(()),
    }
}
