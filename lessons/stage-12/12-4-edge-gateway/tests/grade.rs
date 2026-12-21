use std::{fmt::Debug, time::Duration};

use lesson_12_4_edge_gateway::{AppState, app};
use reqwest::{Client, RequestBuilder, header};
use serde_json::{Value, json};
use tokio::net::TcpListener;

const ECHO_PATH: &str = "/v1/echo";

async fn start() -> (Client, String) {
    let listener = TcpListener::bind("127.0.0.1:0")
        .await
        .expect("绑定本地端口失败");
    let base = format!(
        "http://{}",
        listener.local_addr().expect("读取本地端口失败")
    );
    tokio::spawn(async move {
        axum::serve(listener, app(AppState::new()))
            .await
            .expect("测试网关运行失败");
    });
    let client = Client::builder()
        .no_proxy()
        .timeout(Duration::from_secs(8))
        .build()
        .expect("创建本地 HTTP 客户端失败");
    (client, base)
}

struct Reply {
    status: u16,
    content_type: String,
    request_id: String,
    allow: String,
    body: String,
}

impl Reply {
    fn json(&self, context: &str) -> Value {
        let media_type = self.content_type.split(';').next().unwrap_or("").trim();
        expect(
            context,
            "Content-Type 的媒体类型",
            &"application/json",
            &media_type,
        );
        serde_json::from_str(&self.body).unwrap_or_else(|_| {
            panic!(
                "{context}\n期望：可解析的 JSON 响应体\n实际：{:?}",
                self.body
            )
        })
    }
}

async fn send(request: RequestBuilder, context: &str) -> Reply {
    let response = request
        .send()
        .await
        .unwrap_or_else(|error| panic!("{context}\n期望：本地网关返回 HTTP 响应\n实际：{error}"));
    let read_header = |name| {
        response
            .headers()
            .get(name)
            .and_then(|value| value.to_str().ok())
            .unwrap_or("")
            .to_owned()
    };
    Reply {
        status: response.status().as_u16(),
        content_type: read_header(header::CONTENT_TYPE),
        request_id: read_header(header::HeaderName::from_static("x-request-id")),
        allow: read_header(header::ALLOW),
        body: response
            .text()
            .await
            .unwrap_or_else(|error| panic!("{context}\n期望：可读取的响应体\n实际：{error}")),
    }
}

fn expect<T: PartialEq + Debug>(context: &str, item: &str, expected: &T, actual: &T) {
    if expected != actual {
        panic!("{context}\n期望：{item}为 {expected:?}\n实际：{actual:?}");
    }
}

fn expect_id(context: &str, id: &str) {
    if !id.strip_prefix("req-").is_some_and(|number| {
        !number.is_empty() && number.bytes().all(|byte| byte.is_ascii_digit())
    }) {
        panic!("{context}\n期望：x-request-id 以 req- 开头，后接数字\n实际：{id:?}");
    }
}

fn expect_error(reply: &Reply, status: u16, context: &str) {
    expect(context, "HTTP 状态", &status, &reply.status);
    let body = reply.json(context);
    expect(
        context,
        "error.code",
        &json!("invalid_request"),
        &body["error"]["code"],
    );
    if !body["error"]["message"]
        .as_str()
        .is_some_and(|message| !message.trim().is_empty())
    {
        panic!(
            "{context}\n期望：error.message 为非空文本\n实际：{}",
            body["error"]["message"]
        );
    }
    expect_id(context, &reply.request_id);
    expect(
        context,
        "error.requestId",
        &json!(reply.request_id),
        &body["error"]["requestId"],
    );
}

#[tokio::test]
async fn health_is_public() {
    let (client, base) = start().await;
    let context = "未带凭据访问 GET /healthz";
    let reply = send(client.get(format!("{base}/healthz")), context).await;
    expect(context, "HTTP 状态", &200, &reply.status);
    expect(
        context,
        "status",
        &json!("ok"),
        &reply.json(context)["status"],
    );
}

#[tokio::test]
async fn echo_returns_body() {
    let (client, base) = start().await;
    let context = "向 POST /v1/echo 发送带换行的 UTF-8 文本";
    let text = "  提交审批 📝\n下一行\n";
    let reply = send(
        client.post(format!("{base}{ECHO_PATH}")).body(text),
        context,
    )
    .await;
    expect(context, "HTTP 状态", &200, &reply.status);
    expect(context, "body", &json!(text), &reply.json(context)["body"]);
}

#[tokio::test]
async fn request_ids_match() {
    let (client, base) = start().await;
    let health_context = "读取健康检查的 x-request-id";
    let health = send(client.get(format!("{base}/healthz")), health_context).await;
    expect_id(health_context, &health.request_id);

    let context = "并发发出两条回显请求，核对请求 ID";
    let url = format!("{base}{ECHO_PATH}");
    let (first, second) = tokio::join!(
        send(client.post(&url).body("第一条"), context),
        send(client.post(&url).body("第二条"), context),
    );
    for reply in [&first, &second] {
        expect_id(context, &reply.request_id);
        expect(
            context,
            "requestId",
            &json!(reply.request_id),
            &reply.json(context)["requestId"],
        );
    }
    let ids = [&health.request_id, &first.request_id, &second.request_id];
    if ids[0] == ids[1] || ids[0] == ids[2] || ids[1] == ids[2] {
        panic!("{context}\n期望：健康检查和两条回显请求各有不同的请求 ID\n实际：{ids:?}");
    }
}

#[tokio::test]
async fn unknown_path_has_error() {
    let (client, base) = start().await;
    for path in ["/missing", "/v1/other-path"] {
        let context = format!("访问未注册路径 GET {path}");
        let reply = send(client.get(format!("{base}{path}")), &context).await;
        expect_error(&reply, 404, &context);
    }
}

#[tokio::test]
async fn wrong_method_has_error() {
    let (client, base) = start().await;
    let context = "对已存在的回显路径发送 GET 请求";
    let reply = send(client.get(format!("{base}{ECHO_PATH}")), context).await;
    expect_error(&reply, 405, context);
    if !reply.allow.split(',').any(|method| method.trim() == "POST") {
        panic!(
            "{context}\n期望：Allow 响应头包含 POST\n实际：{:?}",
            reply.allow
        );
    }
}

#[tokio::test]
async fn invalid_text_has_error() {
    let (client, base) = start().await;
    let context = "向 POST /v1/echo 发送不能解码为 UTF-8 的请求体";
    let reply = send(
        client.post(format!("{base}{ECHO_PATH}")).body(vec![0xff]),
        context,
    )
    .await;
    expect_error(&reply, 400, context);
}
