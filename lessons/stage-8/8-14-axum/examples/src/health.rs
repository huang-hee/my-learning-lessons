use axum::{Json, Router, routing::get};
use serde_json::json;

pub fn app() -> Router {
    Router::new().route(
        "/healthz",
        get(|| async { Json(json!({ "status": "ok" })) }),
    )
}

#[cfg(test)]
mod tests {
    use axum::{
        body::{Body, to_bytes},
        http::{Request, StatusCode},
    };
    use serde_json::Value;
    use tower::ServiceExt;

    use super::app;

    #[tokio::test]
    async fn health_is_ok() {
        let request = Request::get("/healthz").body(Body::empty()).unwrap();
        let response = app().oneshot(request).await.unwrap();

        assert_eq!(response.status(), StatusCode::OK);
        let body = to_bytes(response.into_body(), 1024).await.unwrap();
        let body: Value = serde_json::from_slice(&body).unwrap();
        assert_eq!(body["status"], "ok");
    }
}
