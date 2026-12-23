use std::time::Duration;

use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use serde_json::Value;
use tokio::{net::TcpListener, task::JoinHandle};
use tower::util::ServiceExt;

use super::*;
use crate::config::{BffConfig, sha256};

const OVERVIEW: &str = "/v1/enterprise?workspaceId=team%2D1";
const CONNECT: &str = "/v1/enterprise/connect";
const RECEIPTS: &str = "/v1/enterprise/receipts";
const REPLAY: &str = "/v1/enterprise/receipts/evt-1_a/replay";
const WEBHOOK_BODY: &str = "{ \"eventId\": \"evt-1\", \"customer\": \"华东\" }\n";

#[tokio::test]
async fn enterprise_routes_use_policy_and_forward_business_context() {
    let (config, server) = serve_upstream().await;
    let app = router(Arc::new(AppState::new(config)));
    for (method, uri, key, status) in [
        (Method::GET, OVERVIEW, None, StatusCode::OK),
        (Method::POST, CONNECT, Some("connect 1"), StatusCode::OK),
        (
            Method::POST,
            RECEIPTS,
            Some("create 1"),
            StatusCode::CREATED,
        ),
        (Method::POST, REPLAY, Some("replay 1"), StatusCode::OK),
    ] {
        let mut request = business_request(method.clone(), uri, "enterprise-demo-key");
        if let Some(key) = key {
            request
                .headers_mut()
                .insert("idempotency-key", key.parse().unwrap());
        }
        let response = app.clone().oneshot(request).await.unwrap();
        assert_eq!(response.status(), status, "{uri}");
        let result = response_json(response).await;
        assert_eq!(result["uri"], uri);
        assert_eq!(result["method"], method.as_str());
        assert_eq!(result["context"]["tenantId"], "g2-demo");
        assert_eq!(result["context"]["requestId"], "req-enterprise");
        assert!(result["context"].get("runId").is_none());
        assert_eq!(result["key"], json!(key));
        assert_eq!(
            result["context"].get("idempotencyKey"),
            key.map(Value::from).as_ref()
        );
    }
    server.abort();
}

#[tokio::test]
async fn enterprise_routes_reject_invalid_paths_missing_scopes_and_forged_headers() {
    let (config, server) = serve_upstream().await;
    let state = Arc::new(AppState::new(config));
    let app = router(state.clone());
    for (method, uri, header, status) in [
        (Method::HEAD, OVERVIEW, None, StatusCode::METHOD_NOT_ALLOWED),
        (Method::GET, CONNECT, None, StatusCode::METHOD_NOT_ALLOWED),
        (Method::POST, CONNECT, None, StatusCode::BAD_REQUEST),
        (Method::POST, RECEIPTS, None, StatusCode::BAD_REQUEST),
        (Method::POST, REPLAY, None, StatusCode::BAD_REQUEST),
        (
            Method::GET,
            OVERVIEW,
            Some("x-edge-token"),
            StatusCode::BAD_REQUEST,
        ),
        (
            Method::GET,
            OVERVIEW,
            Some("x-enterprise-verified"),
            StatusCode::BAD_REQUEST,
        ),
        (
            Method::POST,
            "/v1/enterprise/connect?workspaceId=team",
            Some("idempotency-key"),
            StatusCode::BAD_REQUEST,
        ),
        (
            Method::POST,
            "/v1/enterprise/receipts/a%2Fb/replay",
            Some("idempotency-key"),
            StatusCode::BAD_REQUEST,
        ),
        (
            Method::POST,
            "/v1/enterprise/receipts/evt/other",
            Some("idempotency-key"),
            StatusCode::NOT_FOUND,
        ),
    ] {
        let mut request = business_request(method, uri, "enterprise-demo-key");
        if let Some(header) = header {
            request.headers_mut().insert(header, "1".parse().unwrap());
        }
        assert_eq!(
            app.clone().oneshot(request).await.unwrap().status(),
            status,
            "{uri}"
        );
    }

    for (uri, scopes) in [
        (CONNECT, vec!["runs:write"]),
        (CONNECT, vec!["runs:read"]),
        (REPLAY, vec!["runs:read", "approvals:write"]),
        (REPLAY, vec!["runs:read", "runs:write"]),
    ] {
        let mut request = business_request(Method::POST, uri, "unused");
        request
            .headers_mut()
            .insert("idempotency-key", "key".parse().unwrap());
        let response = business(
            State(state.clone()),
            Extension(AuthContext {
                subject: "user-1".into(),
                tenant_id: "tenant-1".into(),
                scopes: scopes.into_iter().map(str::to_owned).collect(),
                method: "oidc",
                expires_at: None,
            }),
            Extension(RequestContext {
                request_id: "req-enterprise".into(),
                traceparent: None,
            }),
            request,
        )
        .await;
        assert_eq!(response.status(), StatusCode::FORBIDDEN, "{uri}");
        assert_eq!(
            response_json(response).await["error"]["details"]["policyCode"],
            "insufficient_scope"
        );
    }

    let mut request = business_request(Method::GET, "/v1/workspaces", "demo-key");
    request
        .headers_mut()
        .insert("x-enterprise-verified", "1".parse().unwrap());
    let response = app.oneshot(request).await.unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    server.abort();
}

#[tokio::test]
async fn webhook_verifies_and_forwards_exact_bytes_with_a_fresh_request_id() {
    let (config, server) = serve_upstream().await;
    let app = router(Arc::new(AppState::new(config)));
    let response = app
        .oneshot(webhook_request("accepted", WEBHOOK_BODY))
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    let request_id = response.headers()["x-request-id"]
        .to_str()
        .unwrap()
        .to_owned();
    assert!(Uuid::parse_str(&request_id).is_ok());
    assert!(!response.headers().contains_key("traceparent"));
    assert_eq!(
        response_json(response).await,
        json!({"requestId": request_id, "body": WEBHOOK_BODY})
    );
    server.abort();
}

#[tokio::test]
async fn stalled_webhook_verification_does_not_take_business_slots() {
    let (mut config, server) = serve_upstream().await;
    config.policy_timeout = Duration::from_secs(5);
    config.policy_max_in_flight = 1;
    let app = router(Arc::new(AppState::new(config)));
    let stalled = tokio::spawn(app.clone().oneshot(webhook_request("slow", WEBHOOK_BODY)));
    tokio::time::sleep(Duration::from_millis(100)).await;
    let response = app
        .oneshot(business_request(
            Method::GET,
            OVERVIEW,
            "enterprise-demo-key",
        ))
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    stalled.abort();
    server.abort();
}

#[tokio::test]
async fn webhook_fails_closed_and_applies_bounds_before_forwarding() {
    let (mut config, server) = serve_upstream().await;
    config.policy_timeout = Duration::from_millis(200);
    let app = router(Arc::new(AppState::new(config.clone())));
    for (signature, status, code) in [
        ("wrong", StatusCode::UNAUTHORIZED, "unauthorized"),
        ("reused", StatusCode::CONFLICT, "invalid_request"),
        (
            "down",
            StatusCode::SERVICE_UNAVAILABLE,
            "upstream_unavailable",
        ),
        ("slow", StatusCode::GATEWAY_TIMEOUT, "timeout"),
    ] {
        let response = app
            .clone()
            .oneshot(webhook_request(signature, WEBHOOK_BODY))
            .await
            .unwrap();
        assert_eq!(response.status(), status);
        assert!(!response.headers().contains_key(header::WWW_AUTHENTICATE));
        assert_eq!(response_json(response).await["error"]["code"], code);
    }

    let oversized = "x".repeat(MAX_REQUEST_BYTES + 1);
    let response = app
        .clone()
        .oneshot(webhook_request("not-called", &oversized))
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::PAYLOAD_TOO_LARGE);

    let mut missing_signature = webhook_request("accepted", WEBHOOK_BODY);
    missing_signature
        .headers_mut()
        .remove("x-webhook-signature");
    let response = app.oneshot(missing_signature).await.unwrap();
    assert_eq!(response.status(), StatusCode::UNAUTHORIZED);

    config.policy_url = None;
    let app = router(Arc::new(AppState::new(config)));
    let response = app
        .oneshot(webhook_request("accepted", WEBHOOK_BODY))
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::SERVICE_UNAVAILABLE);
    server.abort();
}

#[tokio::test]
async fn webhook_does_not_bypass_bearer_on_other_routes_or_methods() {
    let (config, server) = serve_upstream().await;
    let app = router(Arc::new(AppState::new(config)));
    for (method, uri, status) in [
        (
            Method::POST,
            "/v1/webhooks/enterprise?next=elsewhere",
            StatusCode::BAD_REQUEST,
        ),
        (
            Method::POST,
            "/v1/webhooks/enterprise/",
            StatusCode::UNAUTHORIZED,
        ),
        (
            Method::POST,
            "/v1/webhooks/%65nterprise",
            StatusCode::UNAUTHORIZED,
        ),
        (Method::GET, WEBHOOK_PATH, StatusCode::UNAUTHORIZED),
        (Method::POST, RECEIPTS, StatusCode::UNAUTHORIZED),
    ] {
        let mut request = webhook_request("not-called", WEBHOOK_BODY);
        *request.method_mut() = method;
        *request.uri_mut() = Uri::from_static(uri);
        assert_eq!(app.clone().oneshot(request).await.unwrap().status(), status);
    }

    for name in ["x-edge-token", "x-enterprise-verified", "content-encoding"] {
        let mut request = webhook_request("not-called", WEBHOOK_BODY);
        request.headers_mut().insert(name, "1".parse().unwrap());
        assert_eq!(
            app.clone().oneshot(request).await.unwrap().status(),
            StatusCode::BAD_REQUEST
        );
    }

    let mut request = webhook_request("not-called", WEBHOOK_BODY);
    request
        .headers_mut()
        .append("x-webhook-timestamp", "1".parse().unwrap());
    assert_eq!(
        app.clone().oneshot(request).await.unwrap().status(),
        StatusCode::UNAUTHORIZED
    );

    let response = app
        .oneshot(business_request(Method::GET, WEBHOOK_PATH, "demo-key"))
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::METHOD_NOT_ALLOWED);
    server.abort();
}

async fn serve_upstream() -> (Config, JoinHandle<()>) {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = format!("http://{}", listener.local_addr().unwrap());
    let mut config = super::super::tests::test_config(Some(BffConfig {
        url: address.parse().unwrap(),
        token: "bff-token".parse().unwrap(),
    }));
    config.policy_url = Some(format!("{address}/internal/policy/check").parse().unwrap());
    config.demo_key_hash = Some(sha256("enterprise-demo-key"));
    let app = Router::new()
        .route("/internal/policy/check", post(policy_check))
        .route("/internal/webhook/verify", post(policy_verify))
        .route(WEBHOOK_PATH, post(bff_webhook))
        .fallback(bff_business);
    let server = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    (config, server)
}

fn business_request(method: Method, uri: &str, token: &str) -> Request {
    Request::builder()
        .method(method)
        .uri(uri)
        .header(header::AUTHORIZATION, format!("Bearer {token}"))
        .header(header::CONTENT_TYPE, "application/json")
        .header("x-request-id", "req-enterprise")
        .body(Body::empty())
        .unwrap()
}

fn webhook_request(signature: &str, body: &str) -> Request {
    Request::builder()
        .method(Method::POST)
        .uri(WEBHOOK_PATH)
        .header("x-webhook-timestamp", "1740000000")
        .header("x-webhook-signature", signature)
        .header("x-request-id", "caller-id")
        .header("x-edge-context", "caller-context")
        .header("traceparent", "caller-trace")
        .header(header::CONTENT_TYPE, "application/json")
        .body(Body::from(body.to_owned()))
        .unwrap()
}

async fn response_json(response: Response) -> Value {
    let bytes = to_bytes(response.into_body(), MAX_REQUEST_BYTES)
        .await
        .unwrap();
    serde_json::from_slice(&bytes).unwrap()
}

async fn policy_check(Json(request): Json<Value>) -> (StatusCode, Json<Value>) {
    let (operation, scope, id) = match request["request"]["path"].as_str().unwrap() {
        "/v1/workspaces" => ("runs.read", "runs:read", "list"),
        "/v1/enterprise" => ("runs.read", "runs:read", "overview"),
        CONNECT => ("runs.create", "runs:write", "connect"),
        RECEIPTS => ("runs.create", "runs:write", "receipts"),
        REPLAY => ("approvals.decide", "approvals:write", "evt-1_a"),
        path => panic!("未知策略路径 {path}"),
    };
    let context = &request["context"];
    assert_eq!(request["operation"], operation);
    assert_eq!(request["resource"]["id"], id);
    assert_eq!(request["resource"]["tenantId"], context["tenantId"]);
    let allowed = context["scopes"]
        .as_array()
        .unwrap()
        .contains(&json!(scope));
    let (status, decision, code) = if allowed {
        (StatusCode::OK, "allow", "allowed")
    } else {
        (StatusCode::FORBIDDEN, "deny", "insufficient_scope")
    };
    (
        status,
        Json(json!({"decision": decision, "code": code, "reason": code, "audit": context})),
    )
}

async fn policy_verify(headers: HeaderMap, body: Bytes) -> StatusCode {
    assert_eq!(body, WEBHOOK_BODY);
    assert_eq!(headers["x-webhook-timestamp"], "1740000000");
    assert!(Uuid::parse_str(headers["x-request-id"].to_str().unwrap()).is_ok());
    assert!(!headers.contains_key("x-edge-context"));
    match headers["x-webhook-signature"].to_str().unwrap() {
        "accepted" => StatusCode::OK,
        "wrong" => StatusCode::UNAUTHORIZED,
        "reused" => StatusCode::CONFLICT,
        "down" => StatusCode::SERVICE_UNAVAILABLE,
        "slow" => {
            tokio::time::sleep(Duration::from_secs(2)).await;
            StatusCode::OK
        }
        signature => panic!("签名不应送到边车 {signature}"),
    }
}

async fn bff_webhook(headers: HeaderMap, body: Bytes) -> Json<Value> {
    assert_eq!(headers["x-edge-token"], "bff-token");
    assert_eq!(headers["x-enterprise-verified"], "1");
    assert_eq!(headers[header::CONTENT_TYPE], "application/json");
    for name in [
        "x-edge-context",
        "authorization",
        "x-webhook-signature",
        "x-webhook-timestamp",
        "traceparent",
        "origin",
    ] {
        assert!(!headers.contains_key(name), "意外收到请求头 {name}");
    }
    Json(
        json!({"requestId": headers["x-request-id"].to_str().unwrap(), "body": String::from_utf8_lossy(&body)}),
    )
}

async fn bff_business(request: Request) -> (StatusCode, Json<Value>) {
    let (parts, _) = request.into_parts();
    assert_eq!(parts.headers["x-edge-token"], "bff-token");
    assert!(!parts.headers.contains_key("x-enterprise-verified"));
    let context = URL_SAFE_NO_PAD
        .decode(parts.headers["x-edge-context"].as_bytes())
        .unwrap();
    let context: Value = serde_json::from_slice(&context).unwrap();
    let status = if parts.uri.path() == RECEIPTS {
        StatusCode::CREATED
    } else {
        StatusCode::OK
    };
    let key = parts
        .headers
        .get("idempotency-key")
        .map(|value| value.to_str().unwrap());
    (
        status,
        Json(
            json!({"context": context, "uri": parts.uri.to_string(), "method": parts.method.as_str(), "key": key}),
        ),
    )
}
