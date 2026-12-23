use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use serde_json::Value;
use tokio::net::TcpListener;
use tower::util::ServiceExt;

use super::*;
use crate::config::{BffConfig, sha256};

const NOTES: &str = "/v1/desktop/notes";
const READ_NOTE: &str = "/v1/desktop/notes?workspaceId=workspace%2D1&eventId=event_1";
const SAVE_NOTE: &str = r#"{"workspaceId":"workspace-1","eventId":"event_1","deviceId":"device-1","baseVersion":0,"text":" 已核对 🧳 "}"#;
const TRACEPARENT: &str = "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01";

#[tokio::test]
async fn desktop_notes_require_authentication_scopes_and_a_single_save_key() {
    let app = router(Arc::new(AppState::new(config("http://127.0.0.1:4072"))));
    for (method, path, token, keys, status, code) in [
        (Method::GET, READ_NOTE, None, &[][..], 401, "unauthorized"),
        (Method::POST, NOTES, None, &[], 401, "unauthorized"),
        (
            Method::PUT,
            NOTES,
            Some("desktop-demo-key"),
            &[],
            405,
            "invalid_request",
        ),
        (
            Method::GET,
            "/v1/desktop/notes/",
            Some("demo-key"),
            &[],
            404,
            "not_found",
        ),
        (
            Method::POST,
            NOTES,
            Some("demo-key"),
            &["save-1"],
            403,
            "policy_denied",
        ),
        (
            Method::POST,
            NOTES,
            Some("desktop-demo-key"),
            &[],
            400,
            "invalid_request",
        ),
        (
            Method::POST,
            NOTES,
            Some("desktop-demo-key"),
            &[" "],
            400,
            "invalid_request",
        ),
        (
            Method::POST,
            NOTES,
            Some("desktop-demo-key"),
            &["same", "same"],
            400,
            "invalid_request",
        ),
    ] {
        let response = app
            .clone()
            .oneshot(request(method, path, token, keys))
            .await
            .unwrap();
        assert_eq!(response.status().as_u16(), status, "{path} {keys:?}");
        assert_eq!(response.headers()["x-request-id"], "req-desktop");
        assert_eq!(response_json(response).await["error"]["code"], code);
    }

    for (method, path) in [(Method::GET, READ_NOTE), (Method::POST, NOTES)] {
        let response = business(
            State(Arc::new(AppState::new(config("http://127.0.0.1:4072")))),
            Extension(AuthContext {
                subject: "user-1".into(),
                tenant_id: "tenant-1".into(),
                scopes: vec!["runs:write".into()],
                method: "oidc",
                expires_at: None,
            }),
            Extension(RequestContext {
                request_id: "req-desktop".into(),
                traceparent: None,
            }),
            request(method, path, None, &["save-1"]),
        )
        .await;
        assert_eq!(response.status(), StatusCode::FORBIDDEN);
        assert_eq!(
            response_json(response).await["error"]["details"]["policyCode"],
            "insufficient_scope"
        );
    }
}

#[tokio::test]
async fn desktop_notes_use_policy_and_forward_the_original_request_and_bff_result() {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = format!("http://{}", listener.local_addr().unwrap());
    let upstream = Router::new()
        .route("/internal/policy/check", post(policy))
        .route(NOTES, any(bff));
    let server = tokio::spawn(async move { axum::serve(listener, upstream).await.unwrap() });
    let mut config = config(&address);
    config.policy_url = Some(format!("{address}/internal/policy/check").parse().unwrap());
    let app = router(Arc::new(AppState::new(config)));

    for (method, path, token, keys, status, body) in [
        (
            Method::GET,
            READ_NOTE,
            "demo-key",
            &[][..],
            StatusCode::OK,
            note(false),
        ),
        (
            Method::POST,
            NOTES,
            "desktop-demo-key",
            &["save-1"],
            StatusCode::OK,
            note(true),
        ),
        (
            Method::POST,
            NOTES,
            "desktop-demo-key",
            &["stale-key"],
            StatusCode::CONFLICT,
            conflict(),
        ),
    ] {
        let response = app
            .clone()
            .oneshot(request(method, path, Some(token), keys))
            .await
            .unwrap();
        assert_eq!(response.status(), status);
        assert_eq!(response.headers()["traceparent"], TRACEPARENT);
        assert_eq!(response_json(response).await, body);
    }
    server.abort();
}

fn config(address: &str) -> Config {
    let mut config = tests::test_config(Some(BffConfig {
        url: address.parse().unwrap(),
        token: "test-internal-key".parse().unwrap(),
    }));
    config.demo_key_hash = Some(sha256("desktop-demo-key"));
    config
}

fn request(method: Method, path: &str, token: Option<&str>, keys: &[&str]) -> Request {
    let is_save = method == Method::POST;
    let mut request = Request::builder()
        .method(method)
        .uri(path)
        .header("x-request-id", "req-desktop")
        .header("traceparent", TRACEPARENT)
        .header("x-edge-token", "caller-value")
        .header("x-edge-context", "caller-value");
    if let Some(token) = token {
        request = request.header(header::AUTHORIZATION, format!("Bearer {token}"));
    }
    for key in keys {
        request = request.header("idempotency-key", *key);
    }
    if is_save {
        request = request.header(header::CONTENT_TYPE, "application/json");
    }
    request
        .body(if is_save {
            Body::from(SAVE_NOTE)
        } else {
            Body::empty()
        })
        .unwrap()
}

async fn response_json(response: Response) -> Value {
    let bytes = to_bytes(response.into_body(), MAX_REQUEST_BYTES)
        .await
        .unwrap();
    serde_json::from_slice(&bytes).unwrap()
}

async fn policy(Json(request): Json<Value>) -> Json<Value> {
    assert_eq!(request["request"]["path"], NOTES);
    assert_eq!(request["resource"]["type"], "desktop");
    assert_eq!(request["resource"]["id"], "notes");
    let context = &request["context"];
    let scopes = context["scopes"].as_array().unwrap();
    assert!(scopes.contains(&json!("runs:read")));
    if request["request"]["method"] == "POST" {
        assert_eq!(request["operation"], "runs.create");
        assert!(scopes.contains(&json!("runs:write")));
    } else {
        assert_eq!(request["operation"], "runs.read");
    }
    Json(json!({"decision": "allow", "code": "allowed", "reason": "allow", "audit": context}))
}

async fn bff(request: Request) -> (StatusCode, Json<Value>) {
    let (parts, body) = request.into_parts();
    let headers = parts.headers;
    assert_eq!(headers["x-edge-token"], "test-internal-key");
    assert_eq!(headers["x-request-id"], "req-desktop");
    assert_eq!(headers["traceparent"], TRACEPARENT);
    assert!(!headers.contains_key(header::AUTHORIZATION));
    let encoded = URL_SAFE_NO_PAD
        .decode(headers["x-edge-context"].as_bytes())
        .unwrap();
    let context: Value = serde_json::from_slice(&encoded).unwrap();
    assert_eq!(context["requestId"], "req-desktop");
    assert_eq!(context["traceparent"], TRACEPARENT);
    assert!(!context["subjectId"].as_str().unwrap().is_empty());
    assert!(context.get("runId").is_none());

    let bytes = to_bytes(body, MAX_REQUEST_BYTES).await.unwrap();
    if parts.method == Method::GET {
        assert_eq!(parts.uri.to_string(), READ_NOTE);
        assert!(bytes.is_empty());
        assert!(context.get("idempotencyKey").is_none());
        return (StatusCode::OK, Json(note(false)));
    }
    assert_eq!(parts.method, Method::POST);
    assert_eq!(headers[header::CONTENT_TYPE], "application/json");
    assert_eq!(bytes.as_ref(), SAVE_NOTE.as_bytes());
    let key = headers["idempotency-key"].to_str().unwrap();
    assert_eq!(context["idempotencyKey"], key);
    match key {
        "save-1" => (StatusCode::OK, Json(note(true))),
        "stale-key" => (StatusCode::CONFLICT, Json(conflict())),
        _ => panic!("unexpected save key: {key}"),
    }
}

fn note(saved: bool) -> Value {
    let audit = if saved {
        json!([{"version": 1, "deviceId": "device-1", "requestId": "req-desktop", "occurredAt": "2026-05-06T09:00:00Z"}])
    } else {
        json!([])
    };
    json!({
        "workspaceId": "workspace-1", "eventId": "event_1", "version": u8::from(saved),
        "text": if saved { " 已核对 🧳 " } else { "" }, "canWrite": saved, "audit": audit,
    })
}

fn conflict() -> Value {
    json!({"error": {
        "code": "invalid_request", "requestId": "req-desktop", "message": "备注已有更新", "retryable": false,
    }})
}
