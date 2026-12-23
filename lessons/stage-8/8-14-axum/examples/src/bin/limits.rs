use std::time::Duration;

use axum::{BoxError, Router, error_handling::HandleErrorLayer, http::StatusCode, routing::get};
use tokio::time::sleep;
use tower::{ServiceBuilder, limit::GlobalConcurrencyLimitLayer, load_shed::LoadShedLayer};
use tower_http::timeout::TimeoutLayer;

async fn slow() -> &'static str {
    sleep(Duration::from_millis(100)).await;
    "查完了"
}

async fn stuck() -> &'static str {
    sleep(Duration::from_secs(60)).await;
    "永远轮不到这一句"
}

/// tower 的层可能返回错误，axum 要求在交出去之前换成响应。
async fn overloaded(_error: BoxError) -> (StatusCode, &'static str) {
    (StatusCode::SERVICE_UNAVAILABLE, "正忙，请稍后再试")
}

#[tokio::main]
async fn main() {
    let too_slow = StatusCode::GATEWAY_TIMEOUT;
    // ServiceBuilder 里从上到下，就是从外到内。
    let limits = ServiceBuilder::new()
        .layer(HandleErrorLayer::new(overloaded))
        .layer(LoadShedLayer::new())
        .layer(GlobalConcurrencyLimitLayer::new(2))
        .layer(TimeoutLayer::with_status_code(
            too_slow,
            Duration::from_millis(300),
        ));
    let app = Router::new()
        .route("/slow", get(slow))
        .route("/stuck", get(stuck))
        .layer(limits);

    println!("超时：{:?}", axum_tour::get(&app, "/stuck").await);
    let (first, second, third) = tokio::join!(
        axum_tour::get(&app, "/slow"),
        axum_tour::get(&app, "/slow"),
        axum_tour::get(&app, "/slow"),
    );
    println!("同时三个：{first:?} {second:?} {third:?}");
}
