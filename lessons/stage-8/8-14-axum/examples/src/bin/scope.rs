use axum::{
    Router,
    extract::Request,
    http::StatusCode,
    middleware::{Next, from_fn},
    routing::post,
};

/// 一律拒绝，只为看清哪些请求会经过它。
async fn deny(_: Request, _: Next) -> StatusCode {
    StatusCode::UNAUTHORIZED
}

#[tokio::main]
async fn main() {
    let deny = from_fn(deny);
    let routes = || Router::new().route("/preview", post(|| async { "预览" }));

    let with_layer = routes().layer(deny.clone());
    let with_route_layer = routes().route_layer(deny);
    for path in ["/preview", "/missing"] {
        // 两个请求都是 GET，/preview 只注册了 POST。
        let (layer, _) = axum_tour::get(&with_layer, path).await;
        let (route_layer, _) = axum_tour::get(&with_route_layer, path).await;
        println!("GET {path}：layer {layer}，route_layer {route_layer}");
    }
}
