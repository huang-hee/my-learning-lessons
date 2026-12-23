use axum::{
    Router,
    extract::Request,
    http::StatusCode,
    middleware::{Next, from_fn},
    response::{IntoResponse, Response},
    routing::get,
};

async fn outer(request: Request, next: Next) -> Response {
    println!("  外层 进");
    let response = next.run(request).await;
    println!("  外层 出，状态码 {}", response.status().as_u16());
    response
}

async fn gate(request: Request, next: Next) -> Response {
    println!("  中层 进");
    if request.headers().get("authorization").is_none() {
        println!("  中层 直接返回");
        return StatusCode::UNAUTHORIZED.into_response();
    }
    let response = next.run(request).await;
    println!("  中层 出");
    response
}

async fn inner(request: Request, next: Next) -> Response {
    println!("  内层 进");
    let response = next.run(request).await;
    println!("  内层 出");
    response
}

async fn policy() -> &'static str {
    println!("    处理函数");
    "650 元"
}

#[tokio::main]
async fn main() {
    // 后加的包在外面。
    let app = Router::new()
        .route("/policy", get(policy))
        .layer(from_fn(inner))
        .layer(from_fn(gate))
        .layer(from_fn(outer));

    println!("带凭据");
    let request = Request::get("/policy").header("authorization", "Bearer lesson-demo");
    axum_tour::send(&app, request.body(Default::default()).unwrap()).await;
    println!("不带凭据");
    axum_tour::get(&app, "/policy").await;
}
