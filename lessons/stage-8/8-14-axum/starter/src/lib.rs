mod fixture;

pub use fixture::{
    Access, AppState, ErrorDetail, POLICIES, Passages, Policy, SourceError, new_request_id,
};

use std::{io, time::Duration};

use axum::{Router, http::StatusCode, routing::get};
use tokio::net::TcpListener;

/// 请求体最多 16 KiB，预览用不到更多。
pub const MAX_BODY_BYTES: usize = 16 * 1024;

pub fn app(state: AppState) -> Router {
    Router::new()
        .route("/healthz", get(|| async { StatusCode::NOT_IMPLEMENTED }))
        .with_state(state)
}

/// 一直服务到 stop 完成。之后不再接受新连接，最多再等 grace 让在途的响应发完。
pub async fn serve(
    listener: TcpListener,
    state: AppState,
    _stop: impl Future<Output = ()> + Send + 'static,
    _grace: Duration,
) -> io::Result<()> {
    axum::serve(listener, app(state)).await
}
