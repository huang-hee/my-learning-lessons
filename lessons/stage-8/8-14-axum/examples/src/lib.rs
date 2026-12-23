//! 各个示例共用：不监听端口，直接把请求交给路由。
pub mod health;

use axum::{
    Router,
    body::{Body, to_bytes},
    http::Request,
};
use tower::ServiceExt;

/// 发一个请求，返回状态码和正文。
pub async fn send(app: &Router, request: Request<Body>) -> (u16, String) {
    let response = app
        .clone()
        .oneshot(request)
        .await
        .expect("路由不会返回错误");
    let status = response.status().as_u16();
    let body = to_bytes(response.into_body(), usize::MAX)
        .await
        .expect("读正文失败");
    (status, String::from_utf8_lossy(&body).into_owned())
}

pub async fn get(app: &Router, path: &str) -> (u16, String) {
    send(
        app,
        Request::get(path).body(Body::empty()).expect("地址合法"),
    )
    .await
}
