use std::{
    fmt::Debug,
    future::Future,
    io::{self, ErrorKind},
    panic::{set_hook, take_hook},
    path::Path,
    sync::{
        Arc, Mutex, Once, PoisonError,
        atomic::{AtomicUsize, Ordering},
    },
    time::{Duration, Instant},
};

use lesson_8_14_axum::{Access, AppState, Passages, Policy, SourceError, app, serve};
use reqwest::{Client, Method, RequestBuilder, Response, header::HeaderValue};
use serde_json::{Value, json};
use tokio::{
    net::{TcpListener, TcpStream},
    sync::{mpsc, oneshot},
    task::JoinHandle,
    time::{sleep, timeout},
};

const TOKEN: &str = "grading-example";
const LIMIT: Duration = Duration::from_secs(5);
const FINANCE_RUN: &str = "run_finance_v2";
const TRAVEL_RUN: &str = "run_travel_v2";

/// 练习代码 panic 时，记下位置和原文。服务跑在别的任务里，客户端只会看到连接断开。
static CRASHES: Mutex<Vec<String>> = Mutex::new(Vec::new());

fn watch_crashes() {
    static HOOK: Once = Once::new();
    HOOK.call_once(|| {
        let previous = take_hook();
        set_hook(Box::new(move |info| {
            let file = info.location().map(|place| Path::new(place.file()));
            if file.is_some_and(|file| file.starts_with("src")) {
                let text = info.to_string();
                CRASHES
                    .lock()
                    .unwrap_or_else(PoisonError::into_inner)
                    .push(text.trim_start_matches("panicked at ").to_owned());
            }
            previous(info);
        }));
    });
    CRASHES
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .clear();
}

/// 把客户端库的内部错误换成说得清的话。
fn readable(actual: impl Debug) -> String {
    let text = format!("{actual:?}");
    if text == "Elapsed(())" || text.contains("TimedOut") {
        return format!("等了 {} 秒没有等到", LIMIT.as_secs());
    }
    if text.contains("source: Error(") {
        return "正文不是要求的 JSON".to_owned();
    }
    if text.contains("ConnectError") {
        return "连不上服务".to_owned();
    }
    if text.starts_with("reqwest::Error") || text.starts_with("Kind(") || text.starts_with("Os {") {
        return "连接中途断开，没有收到完整的响应".to_owned();
    }
    serde_json::from_str::<String>(&text).unwrap_or(text)
}

fn fail(reason: &str, expected: &str, actual: impl Debug) -> ! {
    let crashes = CRASHES.lock().unwrap_or_else(PoisonError::into_inner);
    let crash = crashes.first().map_or(String::new(), |crash| {
        format!("\n运行中练习代码 panic 过：\n{crash}")
    });
    drop(crashes);
    panic!(
        "{reason}\n期望：{expected}\n实际：{}{crash}",
        readable(actual)
    );
}

/// 分块发送请求体：请求头里没有 Content-Length，服务要边收边数。
async fn post_chunked(url: &str, body: &str) -> io::Result<Response> {
    let (host, path) = url
        .trim_start_matches("http://")
        .split_once('/')
        .expect("判题给出的地址里有路径");
    let mut request = format!(
        "POST /{path} HTTP/1.1\r\nHost: {host}\r\nAuthorization: Bearer {TOKEN}\r\n\
         Content-Type: application/json\r\nTransfer-Encoding: chunked\r\n\r\n"
    );
    for piece in body.as_bytes().chunks(4096) {
        let piece = std::str::from_utf8(piece).expect("判题的请求体只有 ASCII");
        request += &format!("{:x}\r\n{piece}\r\n", piece.len());
    }
    request += "0\r\n\r\n";
    let stream = TcpStream::connect(host).await?;
    let mut rest = request.as_bytes();
    while !rest.is_empty() {
        stream.writable().await?;
        match stream.try_write(rest) {
            Ok(sent) => rest = &rest[sent..],
            Err(error) if error.kind() == ErrorKind::WouldBlock => {}
            Err(error) => return Err(error),
        }
    }

    // 响应体有多长由 Content-Length 决定，不等连接关闭。
    let (mut received, mut buffer) = (Vec::new(), [0; 4096]);
    loop {
        if let Some(response) = parse_response(&received) {
            return Ok(response);
        }
        stream.readable().await?;
        match stream.try_read(&mut buffer) {
            Ok(0) => return Err(ErrorKind::UnexpectedEof.into()),
            Ok(size) => received.extend_from_slice(&buffer[..size]),
            Err(error) if error.kind() == ErrorKind::WouldBlock => {}
            Err(error) => return Err(error),
        }
    }
}

/// 还没有收全时返回 None。
fn parse_response(received: &[u8]) -> Option<Response> {
    let end = received.windows(4).position(|bytes| bytes == b"\r\n\r\n")?;
    let head = String::from_utf8_lossy(&received[..end]);
    let mut lines = head.lines();
    let status: u16 = lines.next()?.split(' ').nth(1)?.parse().ok()?;
    let mut response = axum::http::Response::builder().status(status);
    let mut length = 0;
    for (name, value) in lines.filter_map(|line| line.split_once(": ")) {
        if name.eq_ignore_ascii_case("content-length") {
            length = value.parse().ok()?;
        }
        response = response.header(name, value);
    }
    let body = received.get(end + 4..end + 4 + length)?.to_vec();
    response.body(body).ok().map(Response::from)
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
    watch_crashes();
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

async fn listen() -> TcpListener {
    checked(
        TcpListener::bind("127.0.0.1:0").await,
        "测试环境无法绑定回环地址",
        "操作系统分配一个临时端口",
    )
}

impl Server {
    async fn start(state: AppState) -> Self {
        let listener = listen().await;
        Self::run(listener, |listener| async move {
            let _ = axum::serve(listener, app(state)).await;
        })
    }

    fn run<F: Future<Output = ()> + Send + 'static>(
        listener: TcpListener,
        work: impl FnOnce(TcpListener) -> F,
    ) -> Self {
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
        Self {
            base: format!("http://{addr}"),
            client,
            worker: tokio::spawn(work(listener)),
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

/// 错误响应的状态码、JSON 类型和错误体都要对上，返回 error 对象。
async fn error_body(response: Response, status: u16, code: &str, reason: &str) -> Value {
    let expected =
        format!("{status}，JSON 正文为 {{\"error\":{{\"code\":\"{code}\",\"message\":…}}}}");
    let actual = response.status();
    let media = response
        .headers()
        .get("content-type")
        .and_then(|value| value.to_str().ok())
        .unwrap_or("没有 Content-Type")
        .to_owned();
    let text = checked(response.text().await, "读取错误响应失败", &expected);
    let body: Value = serde_json::from_str(&text).unwrap_or(Value::Null);
    let error = body["error"].clone();
    require(
        actual == status
            && media.starts_with("application/json")
            && error["code"] == code
            && error["message"]
                .as_str()
                .is_some_and(|text| !text.is_empty()),
        reason,
        &expected,
        format!("{actual}，{media}，正文 {text}"),
    );
    error
}

impl Drop for Server {
    fn drop(&mut self) {
        self.worker.abort();
    }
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
            // %FF 不是合法的 UTF-8，解不成文字。
            ("%FF", "expense-policy", "v2"),
        ] {
            let response = server
                .preview(
                    library,
                    json!({"document_id": document, "version": version}),
                )
                .await;
            let reason = format!("预览 {library}/{document} {version}，没有这条制度");
            error_body(response, 404, "not_found", &reason).await;
        }
    });
}

#[test]
fn preview_lists_invalid_fields() {
    run(async {
        let server = Server::start(AppState::new(TOKEN)).await;
        let url = server.url("/lesson/libraries/travel/preview");
        let oversized = format!(
            r#"{{"document_id":"expense-policy","version":"v2","note":"{}"}}"#,
            "a".repeat(16 * 1024)
        );
        for (what, body, fields) in [
            ("请求体写到一半就没了", "{", &["body"][..]),
            ("请求体是数组", "[]", &["body"]),
            ("请求体是空的", "", &["body"]),
            ("请求体太大（超过 16 KiB）", &oversized, &["body"]),
            (
                "version 是数字",
                r#"{"document_id":"expense-policy","version":2}"#,
                &["version"],
            ),
            ("缺少 document_id", r#"{"version":"v2"}"#, &["document_id"]),
            (
                "两个字段都不对",
                r#"{"document_id":null}"#,
                &["document_id", "version"],
            ),
        ] {
            let request = server
                .client
                .post(&url)
                .bearer_auth(TOKEN)
                .body(body.to_owned());
            let response = checked(
                request.send().await,
                &format!("{what}时没有收到响应"),
                "400 和统一的错误体",
            );
            let error = error_body(
                response,
                400,
                "invalid_request",
                &format!("{what}时，响应不对"),
            )
            .await;
            let mut named: Vec<_> = error["details"]["fields"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(Value::as_str)
                .collect();
            named.sort_unstable();
            require(
                named == fields,
                &format!("{what}时，details.fields 没有列对"),
                &format!("{fields:?}"),
                &error["details"],
            );
        }
        let what = "请求体太大，而且是分块发送的（没有 Content-Length）";
        // 服务回答得早时，连接可能先断开，重试两次。
        let mut attempt = timeout(LIMIT, post_chunked(&url, &oversized)).await;
        for _ in 0..2 {
            if !matches!(attempt, Ok(Err(_))) {
                break;
            }
            attempt = timeout(LIMIT, post_chunked(&url, &oversized)).await;
        }
        let expected = "400 和统一的错误体";
        let reason = format!("{what}，没有收到响应");
        let response = checked(checked(attempt, &reason, expected), &reason, expected);
        let error = error_body(
            response,
            400,
            "invalid_request",
            &format!("{what}，响应不对"),
        )
        .await;
        require(
            error["details"]["fields"] == json!(["body"]),
            &format!("{what}，details.fields 没有列对"),
            r#"["body"]"#,
            &error["details"],
        );
        let almost = format!(
            r#"{{"document_id":"expense-policy","version":"v2","note":"{}"}}"#,
            "a".repeat(15 * 1024)
        );
        for (what, media, body) in [
            (
                "请求体有 15 KiB，还多带了一个字段",
                "application/json",
                &almost[..],
            ),
            (
                "没有把 Content-Type 声明成 JSON",
                "text/plain",
                r#"{"document_id":"expense-policy","version":"v2"}"#,
            ),
        ] {
            let request = server.client.post(&url).bearer_auth(TOKEN);
            let request = request.header("content-type", media).body(body.to_owned());
            let response = checked(request.send().await, "预览没有返回响应", "200");
            require(
                response.status() == 200,
                &format!("{what}，内容是对的，预览却没有成功"),
                "200",
                response.status(),
            );
        }
    });
}

#[test]
fn guards_only_protected_routes() {
    run(async {
        let called = Arc::new(AtomicUsize::new(0));
        let seen = Arc::clone(&called);
        let server = Server::start(AppState::new(TOKEN).with_source(move |_| {
            seen.fetch_add(1, Ordering::Relaxed);
            Ok(mpsc::channel(1).1)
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
            error_body(
                response,
                401,
                "unauthorized",
                "被拒绝的事件请求，错误体不对",
            )
            .await;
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
            "通过鉴权后检查请求体",
        );
        require(
            accepted.status() == 400,
            "方案名大小写不同、中间有两个空格，凭据仍是对的，却没有放行",
            "通过鉴权，再因为请求体为空返回 400",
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
        error_body(missing, 404, "not_found", "打开没有的运行，响应不对").await;
        let broken = server.events("%FF").await;
        let reason = "地址里的运行编号是 %FF，解不成文字，响应不对";
        error_body(broken, 404, "not_found", reason).await;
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
            let empty_source = AppState::new(TOKEN).with_source(move |_| {
                let (sender, receiver) = mpsc::channel(1);
                if send_empty {
                    checked(
                        sender.try_send(String::new()),
                        "空片段未放入测试来源",
                        "送入一个空片段",
                    );
                }
                Ok(receiver)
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
    let state = AppState::new(TOKEN).with_source(move |policy| {
        let _ = selected.try_send(policy);
        let receiver: Option<Passages> = receiver.lock().unwrap().take();
        Ok(receiver.unwrap_or_else(|| mpsc::channel(1).1))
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

type Logs = Arc<Mutex<Vec<Access>>>;

fn logged(state: AppState) -> (AppState, Logs) {
    let logs = Logs::default();
    let sink = Arc::clone(&logs);
    let state = state.with_log(move |access| sink.lock().unwrap().push(access));
    (state, logs)
}

fn is_request_id(value: &str) -> bool {
    (1..=128).contains(&value.len())
        && value
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || b"._-".contains(&byte))
}

/// 发一个请求，核对响应头里的编号和这次请求的那条日志。返回响应、编号和日志。
async fn tracked(
    request: RequestBuilder,
    logs: &Logs,
    what: &str,
    line: (&str, &str, u16),
) -> (Response, String, Access) {
    logs.lock().unwrap().clear();
    let response = checked(
        request.send().await,
        &format!("{what}，没有收到响应"),
        "一个响应",
    );
    let id = response
        .headers()
        .get("x-request-id")
        .and_then(|value| value.to_str().ok())
        .map(str::to_owned)
        .unwrap_or_else(|| {
            fail(
                &format!("{what}，响应没有带请求编号"),
                "每个响应都有 X-Request-ID，不管成功还是失败",
                format!("{}，没有这个响应头", response.status()),
            )
        });
    let seen = logs.lock().unwrap().clone();
    let (method, path, status) = line;
    let expected = format!("一条日志：{method} {path} {status}，编号 {id}");
    let matches = |access: &Access| {
        access.method == method
            && access.path == path
            && access.status == status
            && access.request_id == id
    };
    require(
        seen.len() == 1 && matches(&seen[0]),
        &format!("{what}，日志和响应对不上"),
        &expected,
        &seen,
    );
    let access = seen[0].clone();
    (response, id, access)
}

#[test]
fn tracks_every_response() {
    run(async {
        let (state, logs) = logged(AppState::new(TOKEN));
        let server = Server::start(state).await;
        let get = |path: &str| server.client.get(server.url(path));
        let health = ("GET", "/healthz", 200);

        let named = get("/healthz").header("X-Request-ID", "web-42.a_b");
        let (_, id, _) = tracked(named, &logs, "带着合法编号访问 /healthz", health).await;
        require(
            id == "web-42.a_b",
            "没有沿用客户端给的编号",
            "web-42.a_b",
            id,
        );

        let (_, first, _) = tracked(get("/healthz"), &logs, "不带编号访问 /healthz", health).await;
        let (_, second, _) = tracked(get("/healthz"), &logs, "不带编号访问 /healthz", health).await;
        require(
            first != second && is_request_id(&first) && is_request_id(&second),
            "没有给编号时，生成的编号不合格",
            "每次一个新编号，由字母、数字、点、下划线、短横线组成",
            (first, second),
        );
        for (what, values) in [
            ("编号里有空格", vec![HeaderValue::from_static("web 42")]),
            ("编号是空的", vec![HeaderValue::from_static("")]),
            (
                "编号有 129 个字符",
                vec![HeaderValue::from_str(&"a".repeat(129)).unwrap()],
            ),
            (
                "编号重复发送了两次",
                vec![
                    HeaderValue::from_static("web-1"),
                    HeaderValue::from_static("web-2"),
                ],
            ),
        ] {
            let mut request = get("/healthz");
            for value in &values {
                request = request.header("X-Request-ID", value);
            }
            let (_, id, _) = tracked(request, &logs, what, health).await;
            require(
                is_request_id(&id) && !values.iter().any(|value| value == id.as_str()),
                &format!("{what}，却被原样用了"),
                "换成服务生成的新编号",
                id,
            );
        }

        let run_path = format!("/v1/runs/{TRAVEL_RUN}/events");
        let line = ("GET", run_path.as_str(), 401);
        let what = "不带凭据打开事件流";
        let (response, ..) = tracked(get(&run_path), &logs, what, line).await;
        error_body(response, 401, "unauthorized", "被拒绝的请求，错误体不对").await;

        let what = "访问没有注册的路径 /missing";
        let (response, ..) = tracked(get("/missing"), &logs, what, ("GET", "/missing", 404)).await;
        error_body(response, 404, "not_found", what).await;

        let what = "用 DELETE 访问 /healthz";
        let request = server
            .client
            .request(Method::DELETE, server.url("/healthz"));
        let (response, ..) = tracked(request, &logs, what, ("DELETE", "/healthz", 404)).await;
        error_body(response, 404, "not_found", what).await;
    });
}

#[test]
fn hides_internal_errors() {
    run(async {
        const REASON: &str = "打不开 /srv/archive/travel-v1.md";
        let state = AppState::new(TOKEN).with_source(|_| Err(SourceError(REASON.to_owned())));
        let (state, logs) = logged(state);
        let server = Server::start(state).await;
        let path = format!("/v1/runs/{TRAVEL_RUN}/events");
        let request = server.client.get(server.url(&path)).bearer_auth(TOKEN);
        let what = "文字来源打不开时";
        let (response, _, access) = tracked(request, &logs, what, ("GET", &path, 500)).await;
        let error = error_body(
            response,
            500,
            "internal_error",
            "文字来源打不开时，响应不对",
        )
        .await;
        require(
            !error.to_string().contains("/srv/archive"),
            "把内部错误的原因发给了客户端",
            "正文里只有错误码和一句通用的说明",
            error,
        );
        require(
            access
                .detail
                .as_deref()
                .is_some_and(|detail| detail.contains(REASON)),
            "日志里没有写明 500 的原因",
            &format!("detail 为「{REASON}」"),
            access.detail,
        );
    });
}

/// 等到端口不再接受连接。用连接的结果当同步点，不靠固定的等待时间。
async fn refused(address: std::net::SocketAddr) -> bool {
    timeout(LIMIT, async {
        while TcpStream::connect(address).await.is_ok() {
            sleep(Duration::from_millis(5)).await;
        }
    })
    .await
    .is_ok()
}

#[test]
fn finishes_streams_before_stopping() {
    run(async {
        let start = |state: AppState, listener: TcpListener, grace: Duration| {
            let (stop, stopped) = oneshot::channel::<()>();
            let (returned, done) = oneshot::channel();
            let server = Server::run(listener, |listener| async move {
                let stopped = async move {
                    let _ = stopped.await;
                };
                let _ = returned.send(serve(listener, state, stopped, grace).await.is_ok());
            });
            (server, stop, done)
        };

        let (state, pieces, _choices) = controlled_source();
        let listener = listen().await;
        let address = listener.local_addr().unwrap();
        let (server, stop, mut done) = start(state, listener, Duration::from_secs(60));
        let mut tap = Tap::open(server.events(TRAVEL_RUN).await);
        tap.expect(1, "run.started", TRAVEL_RUN).await;
        let _ = stop.send(());
        require(
            refused(address).await,
            "发出停机信号后，还能建立新连接",
            "停止监听，新连接被拒绝",
            "5 秒后仍然能连上",
        );
        require(
            timeout(Duration::from_millis(100), &mut done)
                .await
                .is_err(),
            "还有一条事件流没有发完，serve 就返回了",
            "等这条流发完。serve 一返回，进程就会退出，连接跟着断开",
            "serve 已经返回",
        );
        checked(
            pieces.send("停机后的一段".to_owned()).await,
            "停机时把正在进行的事件流断开了",
            "宽限时间内，流可以继续发",
        );
        tap.expect(2, "message.delta", TRAVEL_RUN).await;
        drop(pieces);
        tap.expect(3, "message.completed", TRAVEL_RUN).await;
        tap.expect(4, "run.completed", TRAVEL_RUN).await;
        tap.end().await;
        let returned = timeout(LIMIT, done).await;
        require(
            matches!(returned, Ok(Ok(true))),
            "在途的响应都发完了，serve 还没有返回",
            "没有在途的响应就立刻返回 Ok，不用等满 60 秒的宽限时间",
            "5 秒后仍未返回，或返回了错误",
        );

        // 两个宽限时间一长一短，写死的时间总有一个对不上。
        const SHORT: Duration = Duration::from_millis(200);
        const LONG: Duration = Duration::from_millis(1200);
        // 来源一直开着，流不会自己结束。返回从停机信号到 serve 返回过了多久。
        let measure = async |grace: Duration| {
            let (state, _pieces, _choices) = controlled_source();
            let (server, stop, mut done) = start(state, listen().await, grace);
            if grace == SHORT {
                require(
                    timeout(SHORT * 3, &mut done).await.is_err(),
                    "没有收到停机信号，serve 自己返回了",
                    "一直服务下去，收到停机信号才开始计算 200 毫秒的宽限时间",
                    "启动后不到 0.6 秒，serve 就返回了",
                );
            }
            let mut tap = Tap::open(server.events(TRAVEL_RUN).await);
            tap.expect(1, "run.started", TRAVEL_RUN).await;
            let stopping = Instant::now();
            let _ = stop.send(());
            let returned = timeout(LIMIT, done).await;
            let waited = stopping.elapsed();
            let limit = grace.as_millis();
            require(
                matches!(returned, Ok(Ok(true))),
                "一条不会结束的事件流，把停机一直拖住了",
                &format!("超过 {limit} 毫秒的宽限时间，serve 不再等，返回 Ok"),
                "5 秒后仍未返回，或返回了错误",
            );
            require(
                waited >= grace,
                "事件流还没发完，宽限时间也没到，serve 就返回了",
                &format!("从收到停机信号算起，等满 {limit} 毫秒"),
                format!("只等了 {} 毫秒", waited.as_millis()),
            );
            waited
        };
        // 机器很忙时可能偶尔晚醒，三次都晚才算没按宽限时间返回。
        let in_time = async |grace: Duration, latest: Duration| {
            let mut waited = measure(grace).await;
            for _ in 0..2 {
                if waited < latest {
                    return;
                }
                waited = measure(grace).await;
            }
            require(
                waited < latest,
                "宽限时间早就过了，serve 才返回",
                &format!("宽限时间传的是 {} 毫秒，到时间就返回", grace.as_millis()),
                format!("等了 {} 毫秒", waited.as_millis()),
            );
        };
        tokio::join!(in_time(SHORT, LONG), in_time(LONG, LONG * 2));
    });
}
