use axum::body::Body;
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use serde_json::Value;
use tokio::net::TcpListener;
use tower::util::ServiceExt;

use super::*;
use crate::config::{BffConfig, sha256};

const TASKS: &str = "/v1/tasks";
const RETRY: &str = "/v1/tasks/run_1-a/retry";
const TRACEPARENT: &str = "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01";

#[tokio::test]
async fn task_route_rejects_unsupported_methods_paths_and_malformed_keys() {
    let app = router(Arc::new(AppState::new(config("http://127.0.0.1:4072"))));
    let response = app
        .clone()
        .oneshot(Request::builder().uri(TASKS).body(Body::empty()).unwrap())
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::UNAUTHORIZED);

    for (method, path, keys, status, code) in [
        (Method::DELETE, TASKS, vec![], 405, "invalid_request"),
        (Method::HEAD, TASKS, vec![], 405, "invalid_request"),
        (Method::GET, RETRY, vec![], 405, "invalid_request"),
        (
            Method::POST,
            "/v1/tasks/run_1-a/events",
            vec![],
            405,
            "invalid_request",
        ),
        (Method::GET, "/v1/tasks/", vec![], 404, "not_found"),
        (
            Method::POST,
            "/v1/tasks/run_1-a/unknown",
            vec![],
            404,
            "not_found",
        ),
        (
            Method::POST,
            "/v1/tasks/a%2Fb/cancel",
            vec![],
            400,
            "invalid_request",
        ),
        (Method::GET, "/v1/tasks/%2e", vec![], 400, "invalid_request"),
        (Method::POST, TASKS, vec![], 400, "invalid_request"),
        (Method::POST, RETRY, vec![], 400, "invalid_request"),
        (
            Method::POST,
            RETRY,
            vec!["first", "second"],
            400,
            "invalid_request",
        ),
        (Method::POST, RETRY, vec![" "], 400, "invalid_request"),
    ] {
        let head = method == Method::HEAD;
        let mut request = task_request(method, path, "task-demo-key", "");
        for key in keys {
            request
                .headers_mut()
                .append("idempotency-key", key.parse().unwrap());
        }
        let response = app.clone().oneshot(request).await.unwrap();
        assert_eq!(response.status().as_u16(), status, "{path}");
        assert_eq!(response.headers()["x-request-id"], "req-task");
        if !head {
            let body = response_json(response).await;
            assert_eq!(body["error"]["code"], code, "{path}");
            assert_eq!(body["error"]["requestId"], "req-task");
            assert_eq!(body["error"]["retryable"], false);
        }
    }
}

#[tokio::test]
async fn task_write_requires_read_scope_as_well() {
    let response = business(
        State(Arc::new(AppState::new(config("http://127.0.0.1:4072")))),
        Extension(AuthContext {
            subject: "user-1".into(),
            tenant_id: "tenant-1".into(),
            scopes: vec!["runs:write".into(), "approvals:write".into()],
            method: "oidc",
            expires_at: None,
        }),
        Extension(RequestContext {
            request_id: "req-task".into(),
            traceparent: None,
        }),
        task_request(Method::POST, "/v1/tasks/run_1-a/decision", "unused", "{}"),
    )
    .await;
    assert_eq!(response.status(), StatusCode::FORBIDDEN);
    let body = response_json(response).await;
    assert_eq!(body["error"]["code"], "policy_denied");
    assert_eq!(body["error"]["details"]["policyCode"], "insufficient_scope");
}

#[tokio::test]
async fn task_proxy_forwards_whitelisted_requests_with_trusted_context() {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = format!("http://{}", listener.local_addr().unwrap());
    let upstream = Router::new()
        .route("/internal/policy/check", axum::routing::post(policy))
        .fallback(bff);
    let server = tokio::spawn(async move { axum::serve(listener, upstream).await.unwrap() });
    let mut config = config(&address);
    config.policy_url = Some(format!("{address}/internal/policy/check").parse().unwrap());
    let app = router(Arc::new(AppState::new(config)));

    for (method, path, run_id, key, status) in [
        (
            Method::GET,
            "/v1/tasks?workspaceId=team%2D1",
            None,
            None,
            StatusCode::OK,
        ),
        (
            Method::POST,
            TASKS,
            None,
            Some("create-1"),
            StatusCode::CREATED,
        ),
        (
            Method::GET,
            "/v1/tasks/run_1-a",
            Some("run_1-a"),
            None,
            StatusCode::OK,
        ),
        (
            Method::GET,
            "/v1/tasks/run_1-a/events?after=2",
            Some("run_1-a"),
            None,
            StatusCode::OK,
        ),
        (
            Method::POST,
            "/v1/tasks/run_1-a/decision",
            Some("run_1-a"),
            None,
            StatusCode::OK,
        ),
        (
            Method::POST,
            "/v1/tasks/run_1-a/cancel",
            Some("run_1-a"),
            None,
            StatusCode::OK,
        ),
        (
            Method::POST,
            RETRY,
            Some("run_1-a"),
            Some("retry-1"),
            StatusCode::OK,
        ),
    ] {
        let body = if method == Method::POST { "{}" } else { "" };
        let mut request = task_request(method.clone(), path, "task-demo-key", body);
        if let Some(key) = key {
            request
                .headers_mut()
                .insert("idempotency-key", key.parse().unwrap());
        }
        let response = app.clone().oneshot(request).await.unwrap();
        assert_eq!(response.status(), status, "{method} {path}");
        assert_eq!(response.headers()["traceparent"], TRACEPARENT);
        let result = response_json(response).await;
        assert_eq!(result["body"], body);
        assert_eq!(result["method"], method.as_str());
        assert_eq!(result["uri"], path);
        assert_eq!(result["key"], json!(key));
        assert_eq!(result["context"]["tenantId"], "g2-demo");
        assert_eq!(
            result["context"]["subjectId"],
            format!("g2-demo:{}", &sha256("task-demo-key")[..12])
        );
        assert_eq!(
            result["context"]["scopes"],
            json!(["runs:read", "runs:write", "approvals:write"])
        );
        assert_eq!(result["context"]["requestId"], "req-task");
        assert_eq!(result["context"]["traceparent"], TRACEPARENT);
        assert_eq!(
            result["context"].get("runId"),
            run_id.map(Value::from).as_ref()
        );
        assert_eq!(
            result["context"].get("idempotencyKey"),
            key.map(Value::from).as_ref()
        );
    }

    for path in [
        "/v1/tasks/run_1-a/decision",
        "/v1/tasks/run_1-a/cancel",
        RETRY,
        TASKS,
    ] {
        let mut request = task_request(Method::POST, path, "demo-key", "{}");
        request
            .headers_mut()
            .insert("idempotency-key", "key-1".parse().unwrap());
        let response = app.clone().oneshot(request).await.unwrap();
        assert_eq!(response.status(), StatusCode::FORBIDDEN, "{path}");
        assert_eq!(
            response_json(response).await["error"]["details"]["policyCode"],
            "insufficient_scope"
        );
    }

    let response = app
        .oneshot(task_request(
            Method::GET,
            "/v1/tasks/missing",
            "demo-key",
            "",
        ))
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::NOT_FOUND);
    assert_eq!(response_json(response).await, missing_task());
    server.abort();
}

fn config(address: &str) -> Config {
    let mut config = tests::test_config(Some(BffConfig {
        url: address.parse().unwrap(),
        token: "test-internal-key".parse().unwrap(),
    }));
    config.demo_key_hash = Some(sha256("task-demo-key"));
    config
}

fn task_request(method: Method, path: &str, token: &str, body: &'static str) -> Request {
    Request::builder()
        .method(method)
        .uri(path)
        .header(header::AUTHORIZATION, format!("Bearer {token}"))
        .header(header::CONTENT_TYPE, "application/json")
        .header(header::ORIGIN, "https://workbench.example.test")
        .header("x-request-id", "req-task")
        .header("traceparent", TRACEPARENT)
        .header("x-edge-token", "caller-value")
        .header("x-edge-context", "caller-value")
        .header("x-task-token", "caller-value")
        .body(Body::from(body))
        .unwrap()
}

async fn response_json(response: Response) -> Value {
    let bytes = to_bytes(response.into_body(), MAX_REQUEST_BYTES)
        .await
        .unwrap();
    serde_json::from_slice(&bytes).unwrap()
}

async fn policy(Json(request): Json<Value>) -> (StatusCode, Json<Value>) {
    let context = &request["context"];
    assert_eq!(request["resource"]["type"], "tasks");
    assert_eq!(request["resource"]["tenantId"], context["tenantId"]);
    assert_eq!(context["traceparent"], TRACEPARENT);
    let path = request["request"]["path"].as_str().unwrap();
    let (operation, required) = match request["request"]["method"].as_str().unwrap() {
        "GET" => ("runs.read", "runs:read"),
        "POST" if path.ends_with("/decision") => ("approvals.decide", "approvals:write"),
        "POST" if path.ends_with("/cancel") => ("runs.cancel", "runs:write"),
        "POST" => ("runs.create", "runs:write"),
        method => panic!("unexpected policy method: {method}"),
    };
    assert_eq!(request["operation"], operation);
    let allow = context["scopes"]
        .as_array()
        .unwrap()
        .contains(&json!(required));
    let (status, decision, code) = if allow {
        (StatusCode::OK, "allow", "allowed")
    } else {
        (StatusCode::FORBIDDEN, "deny", "insufficient_scope")
    };
    (
        status,
        Json(json!({"decision": decision, "code": code, "reason": code, "audit": context})),
    )
}

async fn bff(request: Request) -> (StatusCode, Json<Value>) {
    let (parts, body) = request.into_parts();
    let headers = parts.headers;
    assert_eq!(headers["x-edge-token"], "test-internal-key");
    assert_eq!(headers["x-request-id"], "req-task");
    assert_eq!(headers["traceparent"], TRACEPARENT);
    assert_eq!(headers[header::CONTENT_TYPE], "application/json");
    assert_eq!(headers[header::ORIGIN], "https://workbench.example.test");
    assert!(!headers.contains_key(header::AUTHORIZATION));
    assert!(!headers.contains_key("x-task-token"));
    if parts.uri.path() == "/v1/tasks/missing" {
        return (StatusCode::NOT_FOUND, Json(missing_task()));
    }
    let encoded = URL_SAFE_NO_PAD
        .decode(headers["x-edge-context"].as_bytes())
        .unwrap();
    let context: Value = serde_json::from_slice(&encoded).unwrap();
    let bytes = to_bytes(body, MAX_REQUEST_BYTES).await.unwrap();
    let status = if parts.method == Method::POST && parts.uri.path() == TASKS {
        StatusCode::CREATED
    } else {
        StatusCode::OK
    };
    (
        status,
        Json(json!({
            "context": context,
            "method": parts.method.as_str(),
            "uri": parts.uri.to_string(),
            "body": String::from_utf8_lossy(&bytes),
            "key": headers.get("idempotency-key").map(|value| value.to_str().unwrap()),
        })),
    )
}

fn missing_task() -> Value {
    json!({"error": {
        "code": "not_found",
        "requestId": "req-task",
        "message": "任务不存在",
        "retryable": false,
    }})
}
