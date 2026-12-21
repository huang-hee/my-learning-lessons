use std::sync::Arc;

use axum::{
    Extension, Json, Router,
    extract::State,
    http::{HeaderMap, Method, StatusCode, Uri, header},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::get,
};
use serde_json::json;
use uuid::Uuid;

use crate::{
    auth::{AuthContext, Authenticator},
    config::Config,
    policy::{PolicyClient, PolicyError, RunPreview},
};

pub struct AppState {
    authenticator: Authenticator,
    policy: PolicyClient,
}

#[derive(Clone, Debug)]
struct RequestContext {
    request_id: String,
    traceparent: Option<String>,
}

impl AppState {
    pub fn new(config: Config) -> Self {
        Self {
            policy: PolicyClient::new(&config),
            authenticator: Authenticator::new(config),
        }
    }
}

pub fn router(state: Arc<AppState>) -> Router {
    Router::new()
        .route("/healthz", get(healthz))
        .route("/v1/edge-context", get(edge_context))
        .route("/v1/runs/preview", get(runs_preview))
        .fallback(not_found)
        .method_not_allowed_fallback(method_not_allowed)
        .layer(middleware::from_fn_with_state(state.clone(), authenticate))
        .with_state(state)
}

async fn healthz() -> impl IntoResponse {
    Json(json!({"status": "ok"}))
}

async fn edge_context(
    Extension(auth): Extension<AuthContext>,
    Extension(request_context): Extension<RequestContext>,
) -> Json<serde_json::Value> {
    let mut response = serde_json::to_value(auth).expect("AuthContext 可序列化");
    let object = response.as_object_mut().expect("AuthContext 是对象");
    object.insert(
        "request_id".into(),
        serde_json::Value::String(request_context.request_id.clone()),
    );
    if let Some(traceparent) = request_context.traceparent.clone() {
        object.insert("traceparent".into(), serde_json::Value::String(traceparent));
    }
    Json(response)
}

async fn runs_preview(
    State(state): State<Arc<AppState>>,
    Extension(auth): Extension<AuthContext>,
    Extension(request_context): Extension<RequestContext>,
    method: Method,
    uri: Uri,
    headers: HeaderMap,
) -> Response {
    let preview = RunPreview {
        request_id: request_context.request_id,
        traceparent: request_context.traceparent,
        subject_id: auth.subject,
        tenant_id: auth.tenant_id,
        scopes: auth.scopes,
    };
    match state
        .policy
        .check(&preview, method, uri.path(), &headers)
        .await
    {
        Ok(()) => Json(preview).into_response(),
        Err(error) => policy_error_response(error, &preview.request_id),
    }
}

async fn authenticate(
    State(state): State<Arc<AppState>>,
    mut request: axum::extract::Request,
    next: Next,
) -> Response {
    let request_id = request
        .headers()
        .get("x-request-id")
        .and_then(|value| value.to_str().ok())
        .filter(|value| !value.trim().is_empty() && value.len() <= 128)
        .map(str::to_owned)
        .unwrap_or_else(|| Uuid::new_v4().to_string());
    let traceparent = request
        .headers()
        .get("traceparent")
        .and_then(|value| value.to_str().ok())
        .filter(|value| !value.trim().is_empty() && value.len() <= 512)
        .map(str::to_owned);
    request.extensions_mut().insert(RequestContext {
        request_id: request_id.clone(),
        traceparent: traceparent.clone(),
    });

    let mut response = if request.uri().path() == "/healthz" {
        next.run(request).await
    } else {
        match state.authenticator.authenticate(request.headers()).await {
            Ok(context) => {
                request.extensions_mut().insert(context);
                next.run(request).await
            }
            Err(_) => error_response(
                StatusCode::UNAUTHORIZED,
                "unauthorized",
                "缺少或错误的 Bearer 凭据",
                &request_id,
                false,
                None,
            ),
        }
    };

    response.headers_mut().insert(
        "x-request-id",
        request_id
            .parse()
            .expect("request id must be a valid header"),
    );
    if let Some(traceparent) = traceparent {
        response.headers_mut().insert(
            "traceparent",
            traceparent
                .parse()
                .expect("traceparent must be a valid header"),
        );
    }
    if response.status() == StatusCode::UNAUTHORIZED {
        response.headers_mut().insert(
            header::WWW_AUTHENTICATE,
            "Bearer".parse().expect("合法响应头"),
        );
    }
    response
}

async fn not_found(Extension(context): Extension<RequestContext>) -> Response {
    error_response(
        StatusCode::NOT_FOUND,
        "not_found",
        "资源不存在",
        &context.request_id,
        false,
        None,
    )
}

async fn method_not_allowed(Extension(context): Extension<RequestContext>) -> Response {
    error_response(
        StatusCode::METHOD_NOT_ALLOWED,
        "invalid_request",
        "资源不支持此 HTTP 方法",
        &context.request_id,
        false,
        None,
    )
}

fn policy_error_response(error: PolicyError, request_id: &str) -> Response {
    let (status, code, message, retryable, policy_code) = match &error {
        PolicyError::InvalidMetadata => (
            StatusCode::BAD_REQUEST,
            "invalid_request",
            "Origin 或 Content-Length 请求头无效",
            false,
            None,
        ),
        PolicyError::Denied(code) => (
            StatusCode::FORBIDDEN,
            "policy_denied",
            "策略拒绝请求",
            false,
            Some(code.as_str()),
        ),
        PolicyError::BodyTooLarge(code) => (
            StatusCode::PAYLOAD_TOO_LARGE,
            "invalid_request",
            "请求体超过大小限制",
            false,
            Some(code.as_str()),
        ),
        PolicyError::RateLimited(_) => (
            StatusCode::TOO_MANY_REQUESTS,
            "rate_limited",
            "请求超过限流上限",
            true,
            None,
        ),
        PolicyError::Unavailable => (
            StatusCode::SERVICE_UNAVAILABLE,
            "upstream_unavailable",
            "策略服务暂不可用",
            true,
            None,
        ),
        PolicyError::Timeout => (
            StatusCode::GATEWAY_TIMEOUT,
            "timeout",
            "策略服务响应超时",
            true,
            None,
        ),
    };
    let mut response = error_response(status, code, message, request_id, retryable, policy_code);
    if let PolicyError::RateLimited(seconds) = error {
        response.headers_mut().insert(
            header::RETRY_AFTER,
            seconds.to_string().parse().expect("合法的秒数响应头"),
        );
    }
    response
}

fn error_response(
    status: StatusCode,
    code: &str,
    message: &str,
    request_id: &str,
    retryable: bool,
    policy_code: Option<&str>,
) -> Response {
    let mut error = json!({
        "code": code,
        "message": message,
        "requestId": request_id,
        "retryable": retryable,
    });
    if let Some(policy_code) = policy_code {
        error["details"] = json!({"policyCode": policy_code});
    }
    (status, Json(json!({"error": error}))).into_response()
}

#[cfg(test)]
mod tests {
    use axum::{body::Body, http::Request};
    use http_body_util::BodyExt;
    use tower::util::ServiceExt;

    use super::*;

    fn app() -> Router {
        let config = Config {
            host: "127.0.0.1".into(),
            port: 4070,
            api_key_hashes: [crate::config::sha256("demo-key")].into_iter().collect(),
            jwks_url: None,
            issuer: None,
            audience: None,
            policy_url: None,
            policy_timeout: crate::config::DEFAULT_POLICY_TIMEOUT,
            policy_max_in_flight: crate::config::DEFAULT_POLICY_MAX_IN_FLIGHT,
        };
        router(Arc::new(AppState::new(config)))
    }

    #[tokio::test]
    async fn healthz_is_public() {
        let response = app()
            .oneshot(
                Request::builder()
                    .uri("/healthz")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();

        assert_eq!(response.status(), StatusCode::OK);
        assert!(response.headers().contains_key("x-request-id"));
    }

    #[tokio::test]
    async fn protected_route_returns_request_id_and_www_authenticate() {
        let response = app()
            .oneshot(
                Request::builder()
                    .uri("/v1/edge-context")
                    .header("x-request-id", "req-test")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        let status = response.status();
        let headers = response.headers().clone();
        let body = response.into_body().collect().await.unwrap().to_bytes();

        assert_eq!(status, StatusCode::UNAUTHORIZED);
        assert_eq!(headers["x-request-id"], "req-test");
        assert_eq!(headers[header::WWW_AUTHENTICATE], "Bearer");
        assert!(
            String::from_utf8(body.to_vec())
                .unwrap()
                .contains("unauthorized")
        );
    }
}
