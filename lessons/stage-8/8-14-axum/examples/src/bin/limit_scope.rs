use std::time::Duration;

use axum::{Router, error_handling::HandleErrorLayer, http::StatusCode, routing::get};
use tokio::time::sleep;
use tower::{
    ServiceBuilder,
    limit::{ConcurrencyLimitLayer, GlobalConcurrencyLimitLayer},
    load_shed::LoadShedLayer,
};

/// 两条路由，外面套上同一个限流层，每条路由各来两个请求。名额只有 1 个。
macro_rules! try_limit {
    ($title:literal, $limit:expr, $finish:expr) => {{
        let slow = || async { sleep(Duration::from_millis(100)).await };
        let limits = ServiceBuilder::new()
            .layer(HandleErrorLayer::new(|_| async {
                StatusCode::SERVICE_UNAVAILABLE
            }))
            .layer(LoadShedLayer::new())
            .layer($limit);
        let app = Router::new().route("/a", get(slow)).route("/b", get(slow));
        let app: Router = $finish(app.layer(limits));
        let (a1, a2, b1, b2) = tokio::join!(
            axum_tour::get(&app, "/a"),
            axum_tour::get(&app, "/a"),
            axum_tour::get(&app, "/b"),
            axum_tour::get(&app, "/b"),
        );
        println!("{}：/a {} {}，/b {} {}", $title, a1.0, a2.0, b1.0, b2.0);
    }};
}

#[tokio::main]
async fn main() {
    let as_is = |app: Router| app;
    let with_state = |app: Router| app.with_state(());

    try_limit!("Global", GlobalConcurrencyLimitLayer::new(1), as_is);
    try_limit!(
        "普通，没有 with_state",
        ConcurrencyLimitLayer::new(1),
        as_is
    );
    try_limit!(
        "普通，有 with_state",
        ConcurrencyLimitLayer::new(1),
        with_state
    );
}
