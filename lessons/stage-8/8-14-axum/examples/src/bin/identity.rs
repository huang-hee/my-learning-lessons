use axum::{
    Router,
    extract::{Extension, FromRequestParts, Request},
    http::{StatusCode, request::Parts},
    middleware::{Next, from_fn},
    response::Response,
    routing::get,
};

#[derive(Clone)]
struct User(&'static str);

async fn authenticate(mut request: Request, next: Next) -> Result<Response, StatusCode> {
    let token = request.headers().get("authorization");
    let user = match token.and_then(|value| value.to_str().ok()) {
        Some("Bearer token-lin") => User("小林"),
        _ => return Err(StatusCode::UNAUTHORIZED),
    };
    request.extensions_mut().insert(user);
    Ok(next.run(request).await)
}

/// 自己的提取器：没有身份就拒绝，理由写在这里，不用每个函数都判断。
impl<S: Sync> FromRequestParts<S> for User {
    type Rejection = StatusCode;

    async fn from_request_parts(parts: &mut Parts, _: &S) -> Result<Self, StatusCode> {
        parts
            .extensions
            .get::<User>()
            .cloned()
            .ok_or(StatusCode::UNAUTHORIZED)
    }
}

#[tokio::main]
async fn main() {
    let by_extension = |Extension(User(name)): Extension<User>| async move { name };
    let by_extractor = |User(name): User| async move { name };
    let app = Router::new()
        .route("/me", get(by_extension))
        .route("/me2", get(by_extractor))
        .route_layer(from_fn(authenticate))
        // 这两条忘了加鉴权。
        .route("/open/me", get(by_extension))
        .route("/open/me2", get(by_extractor));

    for path in ["/me", "/me2", "/open/me", "/open/me2"] {
        let request = Request::get(path).header("authorization", "Bearer token-lin");
        let request = request.body(Default::default()).unwrap();
        println!("{path} {:?}", axum_tour::send(&app, request).await);
    }
}
