use std::{
    fmt::Debug,
    future::Future,
    sync::{
        Arc, Mutex,
        atomic::{AtomicUsize, Ordering},
    },
    time::Duration,
};

use lesson_8_14_axum::{AppState, Policy, app};
use reqwest::{Client, Response};
use serde_json::{Value, json};
use tokio::{net::TcpListener, sync::mpsc, task::JoinHandle, time::timeout};

const TOKEN: &str = "grading-example";
const LIMIT: Duration = Duration::from_secs(5);
const FINANCE_RUN: &str = "run_finance_v2";
const TRAVEL_RUN: &str = "run_travel_v2";

fn fail(reason: &str, expected: &str, actual: impl Debug) -> ! {
    panic!("{reason}\n期望：{expected}\n实际：{actual:?}");
}

fn require(condition: bool, reason: &str, expected: &str, actual: impl Debug) {
    if !condition {
        fail(reason, expected, actual);
    }
}

fn checked<T, E: Debug>(result: Result<T, E>, reason: &str, expected: &str) -> T {
    result.unwrap_or_else(|error| fail(reason, expected, error))
}

fn run(test: impl Future<Output = ()>) {
    checked(
        tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build(),
        "测试环境启动 Tokio 失败",
        "可在本机启动异步运行时",
    )
    .block_on(test);
}

struct Server {
    base: String,
    client: Client,
    worker: JoinHandle<()>,
}

impl Server {
    async fn start(state: AppState) -> Self {
        let listener = checked(
            TcpListener::bind("127.0.0.1:0").await,
            "测试环境无法绑定回环地址",
            "操作系统分配一个临时端口",
        );
        let addr = checked(listener.local_addr(), "读取监听地址失败", "读取到本机地址");
        let client = checked(
            Client::builder()
                .no_proxy()
                .pool_max_idle_per_host(0)
                .read_timeout(LIMIT)
                .build(),
            "测试环境创建 HTTP 客户端失败",
            "建立回环 HTTP 连接",
        );
        let worker = tokio::spawn(async move {
            let _ = axum::serve(listener, app(state)).await;
        });
        Self {
            base: format!("http://{addr}"),
            client,
            worker,
        }
    }

    fn url(&self, path: &str) -> String {
        format!("{}{path}", self.base)
    }

    async fn events(&self, run_id: &str) -> Response {
        checked(
            self.client
                .get(self.url(&format!("/v1/runs/{run_id}/events")))
                .bearer_auth(TOKEN)
                .send()
                .await,
            "等待 SSE 响应失败",
            "打开连接后可以开始读取响应，不必先等制度文本全部到齐",
        )
    }

    async fn preview(&self, library: &str, body: Value) -> Response {
        checked(
            self.client
                .post(self.url(&format!("/lesson/libraries/{library}/preview")))
                .bearer_auth(TOKEN)
                .json(&body)
                .send()
                .await,
            "请求预览接口失败",
            "预览接口返回 HTTP 响应",
        )
    }
}

impl Drop for Server {
    fn drop(&mut self) {
        self.worker.abort();
    }
}

#[test]
fn health_is_public() {
    run(async {
        let server = Server::start(AppState::new(TOKEN)).await;
        let response = checked(
            server.client.get(server.url("/healthz")).send().await,
            "健康检查没有返回",
            "不带授权头也能访问 /healthz",
        );
        require(
            response.status() == 200,
            "公开健康检查状态错误",
            "200",
            response.status(),
        );
        let media = response
            .headers()
            .get("content-type")
            .and_then(|value| value.to_str().ok())
            .and_then(|value| value.split(';').next())
            .map(|value| value.trim().to_ascii_lowercase());
        require(
            media
                .as_deref()
                .and_then(|value| value.strip_prefix("application/"))
                .is_some_and(|subtype| subtype == "json" || subtype.ends_with("+json")),
            "健康检查没有声明 JSON 响应类型",
            "Content-Type 为 application/json 或 application/…+json，可带参数",
            media,
        );
        let body: Value = checked(
            response.json().await,
            "健康检查的响应体有误",
            "一个 JSON 对象",
        );
        require(
            body == json!({"status": "ok"}),
            "健康检查字段有误",
            "status 为 ok",
            body,
        );
    });
}

#[test]
fn preview_uses_full_policy_identity() {
    run(async {
        let server = Server::start(AppState::new(TOKEN)).await;
        for (library, version, run_id) in [
            ("travel", "v1", "run_travel_v1"),
            ("travel", "v2", TRAVEL_RUN),
            ("finance", "v2", FINANCE_RUN),
        ] {
            let response = server
                .preview(
                    library,
                    json!({"document_id": "expense-policy", "version": version}),
                )
                .await;
            require(
                response.status() == 200,
                "存在的制度无法预览",
                "200，并按库、文档及版本选中制度",
                (library, version, response.status()),
            );
            let body: Value = checked(
                response.json().await,
                "预览结果无法解析",
                "一个包含制度身份的 JSON 对象",
            );
            require(
                body["run_id"] == run_id
                    && body["library_id"] == library
                    && body["document_id"] == "expense-policy"
                    && body["version"] == version,
                "预览选错了制度或漏了身份字段",
                &format!("{library}/expense-policy {version} 对应 {run_id}"),
                body,
            );
        }
        for (library, document, version) in [
            ("travel", "another-policy", "v2"),
            ("travel", "expense-policy", "v9"),
            ("missing", "expense-policy", "v2"),
        ] {
            let response = server
                .preview(
                    library,
                    json!({"document_id": document, "version": version}),
                )
                .await;
            require(
                response.status() == 404,
                "找不到制度时不应退回别的制度",
                "404",
                (library, document, version, response.status()),
            );
        }
    });
}

#[test]
fn preview_rejects_invalid_json() {
    run(async {
        let server = Server::start(AppState::new(TOKEN)).await;
        let url = server.url("/lesson/libraries/travel/preview");
        let valid_json = r#"{"document_id":"expense-policy","version":"v2"}"#;
        for (media_type, body, expected) in [
            (None, valid_json, 415),
            (Some("text/plain"), valid_json, 415),
            (Some("application/json"), valid_json, 200),
            (Some("application/ld+json"), valid_json, 200),
            (Some("application/json"), "{", 400),
            (
                Some("application/json"),
                r#"{"document_id":"expense-policy","version":2}"#,
                422,
            ),
            (
                Some("application/json"),
                r#"{"document_id":"expense-policy"}"#,
                422,
            ),
        ] {
            let mut request = server.client.post(&url).bearer_auth(TOKEN).body(body);
            if let Some(value) = media_type {
                request = request.header("Content-Type", value);
            }
            let response = checked(
                request.send().await,
                "预览未返回 HTTP 响应",
                "返回与媒体类型及 JSON 内容相符的状态",
            );
            require(
                response.status() == expected,
                "预览对该媒体类型或 JSON 内容返回了错误状态",
                &expected.to_string(),
                (media_type, body, response.status()),
            );
        }
    });
}

#[test]
fn bearer_guards_only_protected_routes() {
    run(async {
        let called = Arc::new(AtomicUsize::new(0));
        let seen = Arc::clone(&called);
        let server = Server::start(AppState::with_source(TOKEN, move |_| {
            seen.fetch_add(1, Ordering::Relaxed);
            mpsc::channel(1).1
        }))
        .await;
        let events = server.url(&format!("/v1/runs/{TRAVEL_RUN}/events"));
        for credential in [
            None,
            Some("Bearer incorrect"),
            Some("Basic grading-example"),
            Some("Bearer grading-example-more"),
            Some("Bearer GRADING-EXAMPLE"),
        ] {
            let mut request = server.client.get(&events);
            if let Some(value) = credential {
                request = request.header("Authorization", value);
            }
            let response = checked(request.send().await, "鉴权探测未收到响应", "401 响应");
            require(
                response.status() == 401,
                "事件接口接受了缺失或错误的 Bearer 凭据",
                "401",
                (credential, response.status()),
            );
            let scheme = response
                .headers()
                .get("www-authenticate")
                .and_then(|value| value.to_str().ok())
                .and_then(|value| value.split_whitespace().next());
            require(
                scheme.is_some_and(|value| value.eq_ignore_ascii_case("Bearer")),
                "401 响应缺少鉴权方案",
                "WWW-Authenticate: Bearer",
                scheme,
            );
        }
        let duplicate = checked(
            server
                .client
                .get(&events)
                .bearer_auth(TOKEN)
                .header("Authorization", "Bearer incorrect")
                .send()
                .await,
            "重复授权头探测未收到响应",
            "401 响应",
        );
        require(
            duplicate.status() == 401,
            "鉴权接受了两个 Authorization 值",
            "401",
            duplicate.status(),
        );
        require(
            called.load(Ordering::Relaxed) == 0,
            "被拒绝的请求已经启动了文本来源",
            "来源调用 0 次",
            called.load(Ordering::Relaxed),
        );

        let preview = server.url("/lesson/libraries/travel/preview");
        let denied = checked(
            server.client.post(&preview).send().await,
            "预览鉴权未返回响应",
            "401",
        );
        require(
            denied.status() == 401,
            "预览的 JSON 提取发生在鉴权之前",
            "缺少凭据时先返回 401",
            denied.status(),
        );
        let accepted = checked(
            server
                .client
                .post(&preview)
                .header("Authorization", format!("bEaReR  {TOKEN}"))
                .send()
                .await,
            "正确凭据未得到预览响应",
            "通过鉴权后由 JSON 提取器返回 415",
        );
        require(
            accepted.status() == 415,
            "中间件没有放行合法的 Bearer 凭据",
            "JSON 提取器返回 415",
            accepted.status(),
        );

        let missing = checked(
            server.client.get(server.url("/missing")).send().await,
            "未知路径未返回响应",
            "404",
        );
        require(
            missing.status() == 404,
            "鉴权范围覆盖了未知路径",
            "未注册的路径仍返回 404",
            missing.status(),
        );
        let health = checked(
            server.client.get(server.url("/healthz")).send().await,
            "健康检查未返回响应",
            "200",
        );
        require(
            health.status() == 200,
            "鉴权范围覆盖了健康检查",
            "/healthz 仍公开返回 200",
            health.status(),
        );
    });
}

#[derive(Debug)]
struct Frame {
    id: String,
    kind: String,
    payload: Value,
}

#[allow(
    clippy::manual_is_multiple_of,
    reason = "兼容 Rust 2024 edition 的最低工具链"
)]
fn is_utc_timestamp(at: &str) -> bool {
    let Some(at) = at.strip_suffix('Z') else {
        return false;
    };
    let (seconds, fraction) = at
        .split_once('.')
        .map_or((at, None), |(seconds, fraction)| (seconds, Some(fraction)));
    let bytes = seconds.as_bytes();
    let separators = [(4, b'-'), (7, b'-'), (10, b'T'), (13, b':'), (16, b':')];
    if bytes.len() != 19
        || separators.iter().any(|&(index, byte)| bytes[index] != byte)
        || fraction.is_some_and(|value| {
            !(1..=9).contains(&value.len()) || !value.bytes().all(|byte| byte.is_ascii_digit())
        })
    {
        return false;
    }

    let parse = |part: &str| -> Option<u32> {
        if !part.bytes().all(|byte| byte.is_ascii_digit()) {
            return None;
        }
        part.parse().ok()
    };
    let Some(year) = parse(&seconds[..4]) else {
        return false;
    };
    let month_days = match parse(&seconds[5..7]) {
        Some(1 | 3 | 5 | 7 | 8 | 10 | 12) => 31,
        Some(4 | 6 | 9 | 11) => 30,
        Some(2) if year % 4 == 0 && (year % 100 != 0 || year % 400 == 0) => 29,
        Some(2) => 28,
        _ => return false,
    };
    parse(&seconds[8..10]).is_some_and(|day| (1..=month_days).contains(&day))
        && parse(&seconds[11..13]).is_some_and(|hour| hour < 24)
        && parse(&seconds[14..16]).is_some_and(|minute| minute < 60)
        && parse(&seconds[17..19]).is_some_and(|second| second <= 60)
}

struct Tap {
    response: Response,
    buffer: Vec<u8>,
    eof: bool,
}

impl Tap {
    fn open(response: Response) -> Self {
        require(
            response.status() == 200,
            "无法打开制度事件流",
            "200",
            response.status(),
        );
        let media = response
            .headers()
            .get("content-type")
            .and_then(|value| value.to_str().ok())
            .and_then(|value| value.split(';').next());
        require(
            media.map(str::trim) == Some("text/event-stream"),
            "响应类型不是 SSE",
            "text/event-stream",
            media,
        );
        Self {
            response,
            buffer: Vec::new(),
            eof: false,
        }
    }

    async fn line(&mut self, expected: &str) -> Option<String> {
        loop {
            if let Some(index) = self
                .buffer
                .iter()
                .position(|byte| matches!(byte, b'\r' | b'\n'))
                && (self.buffer[index] != b'\r' || index + 1 < self.buffer.len() || self.eof)
            {
                let crlf =
                    self.buffer[index] == b'\r' && self.buffer.get(index + 1) == Some(&b'\n');
                let bytes = self
                    .buffer
                    .drain(..=index + usize::from(crlf))
                    .take(index)
                    .collect();
                return Some(checked(
                    String::from_utf8(bytes),
                    "事件行不是有效 UTF-8",
                    "UTF-8 文本",
                ));
            }
            if self.eof {
                require(
                    self.buffer.is_empty(),
                    "事件流结束时仍有未闭合的行",
                    "每个字段后都有换行",
                    &self.buffer,
                );
                return None;
            }
            match checked(self.response.chunk().await, "读取事件响应体失败", expected) {
                Some(bytes) => self.buffer.extend_from_slice(&bytes),
                None => self.eof = true,
            }
        }
    }

    async fn next(&mut self, expected: &str) -> Option<Frame> {
        let (mut id, mut kind, mut data) = (String::new(), String::new(), Vec::new());
        while let Some(line) = self.line(expected).await {
            if line.is_empty() {
                if !data.is_empty() {
                    let payload = checked(
                        serde_json::from_str(&data.join("\n")),
                        "SSE 数据无法按 JSON 解析",
                        "data 字段是一个有效的 JSON 对象",
                    );
                    return Some(Frame { id, kind, payload });
                }
                id.clear();
                kind.clear();
            } else if let Some((field, value)) = line.split_once(':') {
                let value = value.strip_prefix(' ').unwrap_or(value);
                match field {
                    "id" => id = value.to_owned(),
                    "event" => kind = value.to_owned(),
                    "data" => data.push(value.to_owned()),
                    _ => {}
                }
            }
        }
        require(
            data.is_empty(),
            "最后一个 SSE 事件没有分隔空行",
            "每个事件以空行结束",
            data,
        );
        None
    }

    async fn expect(&mut self, seq: u64, kind: &str, run_id: &str) -> Value {
        self.expect_with_hint(seq, kind, run_id, &format!("收到 {kind} 事件"))
            .await
    }

    async fn expect_with_hint(
        &mut self,
        seq: u64,
        kind: &str,
        run_id: &str,
        expected: &str,
    ) -> Value {
        // 限制整个事件的等待，避免持续发送其他数据时遮住缺失的事件。
        let frame = checked(
            timeout(LIMIT, self.next(expected)).await,
            "等待 SSE 事件超时",
            expected,
        )
        .unwrap_or_else(|| fail("事件流提前结束", expected, "已到响应体末尾"));
        require(
            frame.id == seq.to_string()
                && frame.kind == kind
                && frame.payload["seq"] == seq
                && frame.payload["type"] == kind
                && frame.payload["run_id"] == run_id
                && frame.payload["at"].as_str().is_some_and(is_utc_timestamp)
                && frame.payload["data"].is_object(),
            "SSE 帧或 JSON 信封字段有误",
            &format!(
                "{expected}。id 和 seq 都为 {seq}，事件名和 type 都为 {kind}，run_id 为 {run_id}，at 为以 Z 结尾的 UTC 时间，data 为对象"
            ),
            &frame,
        );
        frame.payload["data"].clone()
    }

    async fn end(&mut self) {
        let expected = "收到 run.completed 后响应体结束";
        let extra = checked(
            timeout(LIMIT, self.next(expected)).await,
            "等待 SSE 响应结束超时",
            expected,
        );
        require(extra.is_none(), "终态之后还有事件", expected, extra);
    }
}

#[test]
fn stream_uses_agent_events_and_closes() {
    run(async {
        let server = Server::start(AppState::new(TOKEN)).await;
        let missing = server.events("run_unknown").await;
        require(
            missing.status() == 404,
            "不存在的运行打开了事件流",
            "404",
            missing.status(),
        );
        let mut tap = Tap::open(server.events(TRAVEL_RUN).await);
        let start = tap.expect(1, "run.started", TRAVEL_RUN).await;
        require(
            start == json!({}),
            "run.started 的 data 不正确",
            "空对象",
            start,
        );

        let first = tap.expect(2, "message.delta", TRAVEL_RUN).await;
        let second = tap.expect(3, "message.delta", TRAVEL_RUN).await;
        let message = tap.expect(4, "message.completed", TRAVEL_RUN).await;
        let done = tap.expect(5, "run.completed", TRAVEL_RUN).await;
        let message_id = first["message_id"]
            .as_str()
            .filter(|value| !value.is_empty());
        require(
            message_id.is_some()
                && first["message_id"] == second["message_id"]
                && first["message_id"] == message["message_id"],
            "一次回复的消息标识不一致",
            "两段增量与合并消息都有同一个非空 message_id",
            (&first, &second, &message),
        );
        let first_part = first["delta"].as_str().unwrap_or_default();
        let second_part = second["delta"].as_str().unwrap_or_default();
        let text = format!("{first_part}{second_part}");
        require(
            first_part.contains("650 元")
                && second_part.contains("travel/expense-policy v2")
                && message["content"] == text
                && done["output"] == text,
            "制度内容、合并消息或终态输出不正确",
            "travel v2 的两段文字依次含 650 元、制度出处，拼接后等于 content 和 output",
            (first, second, message, done),
        );
        tap.end().await;

        for send_empty in [false, true] {
            let empty_source = AppState::with_source(TOKEN, move |_| {
                let (sender, receiver) = mpsc::channel(1);
                if send_empty {
                    checked(
                        sender.try_send(String::new()),
                        "空片段未放入测试来源",
                        "送入一个空片段",
                    );
                }
                receiver
            });
            let empty = Server::start(empty_source).await;
            let mut tap = Tap::open(empty.events(TRAVEL_RUN).await);
            tap.expect(1, "run.started", TRAVEL_RUN).await;
            let scenario = if send_empty {
                "来源只发了一个空字符串，接下来直接收到 run.completed"
            } else {
                "来源没有发送片段，接下来直接收到 run.completed"
            };
            let done = tap
                .expect_with_hint(2, "run.completed", TRAVEL_RUN, scenario)
                .await;
            require(
                done["output"] == "",
                "无文字时结束事件的输出有误",
                "只发运行的开始和结束，结束事件的 output 为空字符串",
                (scenario, done),
            );
            tap.end().await;
        }
    });
}

fn controlled_source() -> (AppState, mpsc::Sender<String>, mpsc::Receiver<Policy>) {
    let (pieces, receiver) = mpsc::channel(2);
    let (selected, choices) = mpsc::channel(1);
    let receiver = Mutex::new(Some(receiver));
    let state = AppState::with_source(TOKEN, move |policy| {
        let _ = selected.try_send(policy);
        receiver
            .lock()
            .unwrap()
            .take()
            .unwrap_or_else(|| mpsc::channel(1).1)
    });
    (state, pieces, choices)
}

#[test]
fn deltas_arrive_before_source_finishes() {
    run(async {
        let (state, pieces, mut choices) = controlled_source();
        let server = Server::start(state).await;
        let mut tap = Tap::open(server.events(FINANCE_RUN).await);
        tap.expect(1, "run.started", FINANCE_RUN).await;
        let selected = checked(
            timeout(LIMIT, choices.recv()).await,
            "没有查到事件流请求的制度",
            "选中 finance/expense-policy v2",
        );
        require(
            selected.is_some_and(|policy| {
                policy.library_id == "finance"
                    && policy.version == "v2"
                    && policy.document_id == "expense-policy"
            }),
            "事件流选错了制度",
            "选中 finance/expense-policy v2",
            selected.map(|policy| policy.run_id),
        );

        let text = ["第一段\n带换行。", " \t", "第二段含\"引号\"。"];
        for (seq, delta) in (2..).zip(text) {
            // 在真实片段前插入空字符串。它不应占用一个事件序号。
            checked(
                pieces.try_send(String::new()),
                "空片段未放入测试来源",
                "连接还开着，可以继续提供片段",
            );
            checked(
                pieces.try_send(delta.to_owned()),
                "文本来源提早停止",
                "连接还开着，可以继续提供增量",
            );
            let event = tap
                .expect_with_hint(
                    seq,
                    "message.delta",
                    FINANCE_RUN,
                    "来源仍打开且尚未提供下一段文字，收到当前片段后立即发送 message.delta",
                )
                .await;
            require(
                event["delta"] == delta,
                "增量在编码或发送时被改写",
                delta,
                event,
            );
        }
        drop(pieces);
        let message = tap.expect(5, "message.completed", FINANCE_RUN).await;
        let done = tap.expect(6, "run.completed", FINANCE_RUN).await;
        let expected = text.concat();
        require(
            message["content"] == expected && done["output"] == expected,
            "合并消息或终态输出丢失了原文",
            &expected,
            (message, done),
        );
        tap.end().await;
    });
}

#[test]
fn disconnect_releases_request_source() {
    run(async {
        let (state, pieces, _choices) = controlled_source();
        let server = Server::start(state).await;
        let mut tap = Tap::open(server.events(TRAVEL_RUN).await);
        tap.expect(1, "run.started", TRAVEL_RUN).await;
        checked(
            pieces.send("刚开始".to_owned()).await,
            "来源过早关闭",
            "连接未断开时可发送片段",
        );
        tap.expect(2, "message.delta", TRAVEL_RUN).await;

        drop(tap);
        checked(
            timeout(LIMIT, pieces.closed()).await,
            "客户端已断开，但请求专属的来源仍被接收端占用",
            "无需再推任何片段，连接关闭后释放来源的接收端",
        );
    });
}
