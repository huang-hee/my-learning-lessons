use axum::body::Body;
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use serde_json::Value;
use tokio::net::TcpListener;
use tower::util::ServiceExt;

use super::*;
use crate::config::BffConfig;

const DOCUMENTS: &str = "/v1/knowledge/documents";
const SEARCH: &str = "/v1/knowledge/search";
const PLANS: &str = "/v1/knowledge/plans";

#[test]
fn knowledge_operations_reuse_read_and_write_policies() {
    for (method, path, operation, resource_id) in [
        (Method::GET, DOCUMENTS, "runs.read", "list"),
        (Method::POST, DOCUMENTS, "runs.create", "create"),
        (
            Method::GET,
            "/v1/knowledge/documents/source_1-a",
            "runs.read",
            "source_1-a",
        ),
        (
            Method::POST,
            "/v1/knowledge/documents/source_1-a/rollback",
            "runs.create",
            "source_1-a",
        ),
        (Method::POST, SEARCH, "runs.read", "search"),
        (Method::POST, PLANS, "runs.read", "plans"),
    ] {
        let (target, run_id) = business_target(&method, path).unwrap();
        assert_eq!(target.operation, operation, "{method} {path}");
        assert_eq!(target.resource_type, "knowledge");
        assert_eq!(target.resource_id, resource_id);
        assert_eq!(run_id, None);
    }
}

#[tokio::test]
async fn knowledge_routes_require_authentication_and_canonical_paths() {
    let config = tests::test_config(Some(bff_config("http://127.0.0.1:4072")));
    let app = router(Arc::new(AppState::new(config)));
    let response = app
        .clone()
        .oneshot(Request::get(DOCUMENTS).body(Body::empty()).unwrap())
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::UNAUTHORIZED);

    for (method, path, status, code) in [
        (Method::GET, SEARCH, 405, "invalid_request"),
        (Method::HEAD, DOCUMENTS, 405, "invalid_request"),
        (Method::DELETE, DOCUMENTS, 405, "invalid_request"),
        (Method::GET, "/v1/knowledge/unknown", 404, "not_found"),
        (Method::GET, "/v1/knowledge/documents/", 404, "not_found"),
        (
            Method::GET,
            "/v1/knowledge/documents/%2e",
            400,
            "invalid_request",
        ),
        (
            Method::GET,
            "/v1/knowledge/documents/%61",
            400,
            "invalid_request",
        ),
        (
            Method::POST,
            "/v1/knowledge/documents/a%2Fb/rollback",
            400,
            "invalid_request",
        ),
    ] {
        let head = method == Method::HEAD;
        let response = app
            .clone()
            .oneshot(knowledge_request(method, path, Body::empty()))
            .await
            .unwrap();
        assert_eq!(response.status().as_u16(), status, "{path}");
        assert_eq!(response.headers()["x-request-id"], "req-knowledge");
        if !head {
            let error = response_json(response).await;
            assert_eq!(error["error"]["code"], code);
            assert_eq!(error["error"]["requestId"], "req-knowledge");
        }
    }
}

#[tokio::test]
async fn knowledge_proxy_checks_scope_and_forwards_trusted_request() {
    let (app, server) = proxy_fixture().await;
    let body = r#"{"workspaceId":"demo","question":"上海住宿每晚上限是多少？"}"#;
    let response = app
        .clone()
        .oneshot(knowledge_request(Method::POST, SEARCH, Body::from(body)))
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    let result = response_json(response).await;
    assert_eq!(result["body"], body);
    assert_eq!(result["contentType"], "application/json");
    assert_eq!(result["origin"], "https://workbench.example.test");
    assert_eq!(result["context"]["tenantId"], "api-key");
    assert_eq!(
        result["context"]["subjectId"],
        format!("api-key:{}", &crate::config::sha256("demo-key")[..12])
    );
    assert_eq!(result["context"]["scopes"], json!(["runs:read"]));
    assert_eq!(result["context"]["requestId"], "req-knowledge");
    assert_eq!(
        result["context"]["traceparent"],
        "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01"
    );
    assert_eq!(result["context"].get("runId"), None);

    let path = "/v1/knowledge/documents/source_1-a?workspaceId=qa%2Dseoul&version=2";
    let response = app
        .clone()
        .oneshot(knowledge_request(Method::GET, path, Body::empty()))
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(response_json(response).await["uri"], path);

    let response = app
        .oneshot(knowledge_request(Method::POST, DOCUMENTS, Body::empty()))
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::FORBIDDEN);
    assert_eq!(
        response_json(response).await["error"]["details"]["policyCode"],
        "insufficient_scope"
    );
    server.abort();
}

#[tokio::test]
async fn knowledge_proxy_limits_actual_bytes_without_changing_run_limit() {
    let (app, server) = proxy_fixture().await;
    for (method, path, size, status) in [
        (
            Method::POST,
            PLANS,
            MAX_KNOWLEDGE_REQUEST_BYTES,
            StatusCode::OK,
        ),
        (
            Method::POST,
            PLANS,
            MAX_KNOWLEDGE_REQUEST_BYTES + 1,
            StatusCode::PAYLOAD_TOO_LARGE,
        ),
        (
            Method::GET,
            "/v1/runs",
            MAX_KNOWLEDGE_REQUEST_BYTES + 1,
            StatusCode::OK,
        ),
    ] {
        let response = app
            .clone()
            .oneshot(knowledge_request(
                method,
                path,
                Body::from("a".repeat(size)),
            ))
            .await
            .unwrap();
        assert_eq!(response.status(), status, "{size} bytes to {path}");
        if status == StatusCode::PAYLOAD_TOO_LARGE {
            assert_eq!(
                response_json(response).await["error"]["code"],
                "invalid_request"
            );
        }
    }
    server.abort();
}

fn bff_config(address: &str) -> BffConfig {
    BffConfig {
        url: address.parse().unwrap(),
        token: "test-internal-key".parse().unwrap(),
    }
}

fn knowledge_request(method: Method, path: &str, body: Body) -> Request {
    Request::builder()
        .method(method)
        .uri(path)
        .header(header::AUTHORIZATION, "Bearer demo-key")
        .header(header::CONTENT_TYPE, "application/json")
        .header(header::ORIGIN, "https://workbench.example.test")
        .header("x-request-id", "req-knowledge")
        .header(
            "traceparent",
            "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01",
        )
        .header("x-edge-token", "client-value")
        .header("x-edge-context", "client-value")
        .header("x-knowledge-token", "client-value")
        .body(body)
        .unwrap()
}

async fn response_json(response: Response) -> Value {
    let bytes = to_bytes(response.into_body(), MAX_REQUEST_BYTES)
        .await
        .unwrap();
    serde_json::from_slice(&bytes).unwrap()
}

async fn proxy_fixture() -> (Router, tokio::task::JoinHandle<()>) {
    async fn policy(Json(request): Json<Value>) -> (StatusCode, Json<Value>) {
        let context = &request["context"];
        assert_eq!(request["resource"]["tenantId"], context["tenantId"]);
        let required = match request["operation"].as_str().unwrap() {
            "runs.read" => "runs:read",
            "runs.create" => "runs:write",
            operation => panic!("unexpected policy operation: {operation}"),
        };
        let (status, decision, code) = if context["scopes"]
            .as_array()
            .unwrap()
            .contains(&json!(required))
        {
            (StatusCode::OK, "allow", "allowed")
        } else {
            (StatusCode::FORBIDDEN, "deny", "insufficient_scope")
        };
        (
            status,
            Json(json!({"decision": decision, "code": code, "reason": code, "audit": context})),
        )
    }

    async fn bff(request: Request) -> Json<Value> {
        let (parts, body) = request.into_parts();
        let headers = parts.headers;
        assert_eq!(headers["x-edge-token"], "test-internal-key");
        assert_eq!(headers["x-request-id"], "req-knowledge");
        assert!(!headers.contains_key(header::AUTHORIZATION));
        assert!(!headers.contains_key("x-knowledge-token"));
        let context = URL_SAFE_NO_PAD
            .decode(headers["x-edge-context"].as_bytes())
            .unwrap();
        let context: Value = serde_json::from_slice(&context).unwrap();
        let bytes = to_bytes(body, MAX_REQUEST_BYTES).await.unwrap();
        Json(json!({
            "context": context,
            "uri": parts.uri.to_string(),
            "body": String::from_utf8_lossy(&bytes),
            "contentType": headers[header::CONTENT_TYPE].to_str().unwrap(),
            "origin": headers[header::ORIGIN].to_str().unwrap(),
        }))
    }

    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = format!("http://{}", listener.local_addr().unwrap());
    let server = tokio::spawn(async move {
        let upstream = Router::new()
            .route("/internal/policy/check", axum::routing::post(policy))
            .fallback(bff);
        axum::serve(listener, upstream).await.unwrap();
    });
    let mut config = tests::test_config(Some(bff_config(&address)));
    config.policy_url = Some(format!("{address}/internal/policy/check").parse().unwrap());
    (router(Arc::new(AppState::new(config))), server)
}
