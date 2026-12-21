use axum::{
    body::{Body, to_bytes},
    http::{HeaderMap, HeaderValue, Request, StatusCode, header},
    response::Response,
};
use lesson_12_5_auth_tenant::{AppState, Verifier, app, authenticate};
use serde_json::{Value, json};
use tower::ServiceExt;

fn equal<T: std::fmt::Debug + PartialEq>(context: &str, actual: T, expected: T) {
    if actual != expected {
        panic!("{context}\n期望：{expected:?}\n实际：{actual:?}");
    }
}

fn authorization(value: &'static str) -> HeaderMap {
    let mut headers = HeaderMap::new();
    headers.insert(header::AUTHORIZATION, HeaderValue::from_static(value));
    headers
}

async fn request(path: &str, method: &str, auth: Option<&str>, tenant: Option<&str>) -> Response {
    let mut builder = Request::builder().method(method).uri(path);
    if let Some(auth) = auth {
        builder = builder.header(header::AUTHORIZATION, auth);
    }
    if let Some(tenant) = tenant {
        builder = builder.header("x-tenant-id", tenant);
    }
    let request = builder.body(Body::empty()).expect("判题请求格式有效");
    app(AppState::new())
        .oneshot(request)
        .await
        .expect("路由返回响应")
}

#[tokio::test]
async fn health_is_public() {
    let response = request("/healthz", "GET", None, None).await;
    equal(
        "访问没有凭据的健康检查路由",
        response.status(),
        StatusCode::OK,
    );
}

#[test]
fn bearer_token_builds_context() {
    let result = authenticate(&authorization("Bearer demo-alice"), &Verifier::demo());
    equal(
        "从 Alice 的已登记凭据查找身份",
        result.map(|context| context.subject),
        Ok("alice".into()),
    );
}

#[test]
fn bearer_allows_multiple_spaces() {
    let headers = authorization("bEaReR   demo-alice");
    let result = authenticate(&headers, &Verifier::demo());
    equal(
        "用大小写混合的方案名和三个空格分隔凭据",
        result.map(|context| context.subject),
        Ok("alice".into()),
    );
}

#[test]
fn scope_is_preserved() {
    for (auth, scopes) in [
        ("Bearer demo-alice", vec!["runs:read"]),
        ("Bearer demo-admin", vec!["runs:read", "runs:write"]),
    ] {
        let result = authenticate(&authorization(auth), &Verifier::demo()).map(|mut context| {
            context.scopes.sort();
            context.scopes
        });
        equal(
            "读取已登记身份的完整权限列表",
            result,
            Ok(scopes.into_iter().map(str::to_owned).collect()),
        );
    }
}

#[test]
fn missing_header_is_unauthorized() {
    let result = authenticate(&HeaderMap::new(), &Verifier::demo());
    equal(
        "请求没有 Authorization 授权头",
        result,
        Err(StatusCode::UNAUTHORIZED),
    );
}

#[test]
fn invalid_credentials_are_unauthorized() {
    let verifier = Verifier::demo();
    for (value, detail) in [
        ("Bearer stranger", "未知凭据"),
        ("Basic demo-alice", "错误的授权方案名"),
        ("Bearer", "缺少凭据部分"),
        ("Bearer   ", "凭据只有空格"),
        ("Bearer demo-alice extra", "凭据后有额外字段"),
        ("Bearer\tdemo-alice", "方案名和凭据用制表符分隔"),
    ] {
        equal(
            detail,
            authenticate(&authorization(value), &verifier),
            Err(StatusCode::UNAUTHORIZED),
        );
    }

    let mut duplicates = authorization("Bearer demo-alice");
    duplicates.append(
        header::AUTHORIZATION,
        HeaderValue::from_static("Bearer demo-bob"),
    );
    equal(
        "请求同时携带两条 Authorization 授权头",
        authenticate(&duplicates, &verifier),
        Err(StatusCode::UNAUTHORIZED),
    );
}

#[tokio::test]
async fn tenant_comes_from_verified_context() {
    for (auth, tenant_hint, subject, tenant) in [
        ("Bearer demo-alice", "beta", "alice", "acme"),
        ("Bearer demo-bob", "acme", "bob", "beta"),
    ] {
        let response = request("/v1/me", "GET", Some(auth), Some(tenant_hint)).await;
        equal(
            "合法凭据访问身份路由时传入了另一个租户的请求头",
            response.status(),
            StatusCode::OK,
        );
        let body = to_bytes(response.into_body(), 4096)
            .await
            .unwrap_or_else(|error| {
                panic!("读取身份路由的响应体\n期望：不超过 4096 字节的 JSON\n实际：{error}");
            });
        let context = serde_json::from_slice::<Value>(&body).unwrap_or_else(|_| {
            panic!(
                "解析身份路由的响应体\n期望：包含主体和租户的 JSON\n实际：{}",
                String::from_utf8_lossy(&body)
            );
        });
        equal(
            "读取身份路由返回的主体和租户",
            (&context["subject"], &context["tenant"]),
            (&json!(subject), &json!(tenant)),
        );
    }
}

#[tokio::test]
async fn protected_routes_challenge() {
    for (path, method, auth) in [
        ("/v1/me", "GET", None),
        ("/v1/runs", "POST", Some("Bearer stranger")),
    ] {
        let response = request(path, method, auth, None).await;
        equal(
            "未建立身份时访问受保护路由",
            response.status(),
            StatusCode::UNAUTHORIZED,
        );
        let scheme = response
            .headers()
            .get(header::WWW_AUTHENTICATE)
            .and_then(|value| value.to_str().ok());
        equal("读取鉴权失败的质询响应头", scheme, Some("Bearer"));
        let body = to_bytes(response.into_body(), 4096)
            .await
            .unwrap_or_else(|error| {
                panic!("读取鉴权失败的响应体\n期望：不超过 4096 字节的响应\n实际：{error}");
            });
        equal(
            "检查鉴权失败响应是否包含收到的凭据",
            String::from_utf8_lossy(&body).contains("stranger"),
            false,
        );
    }
}

#[tokio::test]
async fn write_requires_exact_scope() {
    for (auth, scenario, expected) in [
        ("Bearer demo-admin", "持有写入权限", StatusCode::NO_CONTENT),
        ("Bearer demo-alice", "只有读取权限", StatusCode::FORBIDDEN),
        (
            "Bearer demo-bob",
            "持有名称相似的预览权限",
            StatusCode::FORBIDDEN,
        ),
    ] {
        let response = request("/v1/runs", "POST", Some(auth), None).await;
        equal(scenario, response.status(), expected);
    }
}
