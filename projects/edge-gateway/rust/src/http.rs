use std::sync::Arc;

use axum::{
    Json, Router,
    extract::State,
    http::{StatusCode, header},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::get,
};
use serde_json::json;
use uuid::Uuid;

use crate::{
    auth::{AuthContext, Authenticator},
    config::Config,
};

#[derive(Clone)]
pub struct AppState {
    pub authenticator: Authenticator,
}

#[derive(Clone, Debug)]
pub struct RequestContext {
    pub request_id: String,
    pub traceparent: Option<String>,
}

impl AppState {
    pub fn new(config: Config) -> Self {
        Self {
            authenticator: Authenticator::new(config),
        }
    }
}

pub fn router(state: Arc<AppState>) -> Router {
    Router::new()
        .route("/healthz", get(healthz))
        .route("/v1/edge-context", get(edge_context))
        .fallback(not_found)
        .layer(middleware::from_fn_with_state(state.clone(), authenticate))
        .with_state(state)
}

async fn healthz() -> impl IntoResponse {
    Json(json!({"status": "ok"}))
}

async fn edge_context(
    State(_state): State<Arc<AppState>>,
    auth: axum::Extension<AuthContext>,
    request_context: axum::Extension<RequestContext>,
) -> Json<serde_json::Value> {
    let mut response = serde_json::to_value(auth.0).expect("AuthContext 可序列化");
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

async fn authenticate(
    State(state): State<Arc<AppState>>,
    mut request: axum::extract::Request,
    next: Next,
) -> Response {
    let request_id = request
        .headers()
        .get("x-request-id")
        .and_then(|value| value.to_str().ok())
        .filter(|value| !value.is_empty())
        .map(str::to_owned)
        .unwrap_or_else(|| Uuid::new_v4().to_string());
    let traceparent = request
        .headers()
        .get("traceparent")
        .and_then(|value| value.to_str().ok())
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
            Err(_) => (
                StatusCode::UNAUTHORIZED,
                Json(json!({
                    "error": {
                        "code": "unauthorized",
                        "message": "缺少或错误的 Bearer 凭据"
                    }
                })),
            )
                .into_response(),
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

async fn not_found() -> impl IntoResponse {
    (
        StatusCode::NOT_FOUND,
        Json(json!({"error": {"code": "not_found", "message": "资源不存在"}})),
    )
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
