use axum::{
    Router,
    body::{Body, to_bytes},
    http::{Request, header},
};
use lesson_12_5_auth_tenant::{AppState, app};
use tower::ServiceExt;

#[tokio::main]
async fn main() {
    let router = app(AppState::new());

    println!("第 1 幕 · 公开的健康检查与受保护的身份路由");
    show(&router, "GET", "/healthz", None, None).await;
    show(&router, "GET", "/v1/me", None, None).await;

    println!("第 2 幕 · 按凭据建立租户上下文");
    show(&router, "GET", "/v1/me", Some("Bearer demo-alice"), None).await;
    show(
        &router,
        "GET",
        "/v1/me",
        Some("Bearer demo-bob"),
        Some("acme"),
    )
    .await;

    println!("第 3 幕 · 创建运行前检查写入权限");
    show(&router, "POST", "/v1/runs", Some("Bearer demo-alice"), None).await;
    show(&router, "POST", "/v1/runs", Some("Bearer demo-admin"), None).await;
}

async fn show(router: &Router, method: &str, path: &str, auth: Option<&str>, tenant: Option<&str>) {
    let mut request = Request::builder().method(method).uri(path);
    if let Some(auth) = auth {
        request = request.header(header::AUTHORIZATION, auth);
    }
    if let Some(tenant) = tenant {
        request = request.header("x-tenant-id", tenant);
    }
    let request = request.body(Body::empty()).expect("示例请求有效");
    let response = router.clone().oneshot(request).await.expect("路由返回响应");
    let status = response.status().as_u16();
    let body = to_bytes(response.into_body(), 4096)
        .await
        .expect("示例响应有限");
    let body = String::from_utf8_lossy(&body);
    if body.is_empty() {
        println!("{method} {path} → {status}");
    } else {
        println!("{method} {path} → {status} {body}");
    }
}
