//! 调用上游（策略边车、BFF、身份服务）失败时的分类和日志。
//!
//! 每次失败在标准错误写一行 JSON，字段沿用工作台其他服务的名字：`level`、`time`、`msg`、`err` 和
//! pino 一致，`requestId`、`trace_id` 用来和其他服务的日志对上。只写路径，不写查询参数、请求头和
//! 请求体，它们可能带着票据、凭据或用户内容。

use std::{
    error::Error,
    io::{self, Write},
    time::{Instant, SystemTime, UNIX_EPOCH},
};

use serde_json::{Value, json};

/// pino 的 warn。
const WARN: u8 = 40;

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum FailureKind {
    Timeout,
    /// 连不上：地址解析不了、端口没有监听或 TLS 握手失败。
    Connect,
    /// 连上之后中断，或读写出错。
    Transport,
    /// 收到了响应，但状态码、大小或内容不符合约定。
    InvalidResponse,
}

impl FailureKind {
    fn as_str(self) -> &'static str {
        match self {
            Self::Timeout => "timeout",
            Self::Connect => "connect",
            Self::Transport => "transport",
            Self::InvalidResponse => "invalid_response",
        }
    }
}

#[derive(Debug)]
pub struct Failure {
    pub kind: FailureKind,
    reason: String,
}

impl Failure {
    pub fn new(kind: FailureKind, reason: impl Into<String>) -> Self {
        Self {
            kind,
            reason: reason.into(),
        }
    }

    pub fn invalid(reason: impl Into<String>) -> Self {
        Self::new(FailureKind::InvalidResponse, reason)
    }
}

impl From<reqwest::Error> for Failure {
    fn from(error: reqwest::Error) -> Self {
        let kind = if error.is_timeout() {
            FailureKind::Timeout
        } else if error.is_connect() {
            FailureKind::Connect
        } else {
            FailureKind::Transport
        };
        // 地址里可能有凭据或票据，先去掉。最里层的错误才说明原因，外层只有「发送请求失败」。
        let error = error.without_url();
        let mut cause: &dyn Error = &error;
        while let Some(source) = cause.source() {
            cause = source;
        }
        Self::new(kind, cause.to_string())
    }
}

/// 一次上游调用。开始时创建，失败时用它写日志，耗时从创建算起。
pub struct Call<'a> {
    target: &'static str,
    method: &'a str,
    path: &'a str,
    request_id: Option<&'a str>,
    traceparent: Option<&'a str>,
    started: Instant,
}

impl<'a> Call<'a> {
    pub fn start(target: &'static str, method: &'a str, path: &'a str) -> Self {
        Self {
            target,
            method,
            path,
            request_id: None,
            traceparent: None,
            started: Instant::now(),
        }
    }

    pub fn for_request(mut self, request_id: &'a str, traceparent: Option<&'a str>) -> Self {
        self.request_id = Some(request_id);
        self.traceparent = traceparent;
        self
    }

    pub fn log(&self, failure: &Failure) {
        // eprintln! 在标准错误已关闭时会 panic，写不了日志不应当影响请求
        let _ = writeln!(io::stderr(), "{}", self.record(failure));
    }

    fn record(&self, failure: &Failure) -> Value {
        let time = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_millis() as u64;
        let mut record = json!({
            "level": WARN,
            "time": time,
            "msg": "调用上游失败",
            "target": self.target,
            "method": self.method,
            "path": self.path,
            "error": failure.kind.as_str(),
            "err": failure.reason,
            "durationMs": self.started.elapsed().as_millis() as u64,
        });
        if let Some(request_id) = self.request_id {
            record["requestId"] = request_id.into();
        }
        if let Some(trace_id) = self.traceparent.and_then(trace_id) {
            record["trace_id"] = trace_id.into();
        }
        record
    }
}

/// `traceparent` 的第二段，32 位小写十六进制。
fn trace_id(traceparent: &str) -> Option<&str> {
    traceparent.split('-').nth(1).filter(|id| {
        id.len() == 32
            && id
                .bytes()
                .all(|byte| matches!(byte, b'0'..=b'9' | b'a'..=b'f'))
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn record_carries_request_target_kind_and_duration() {
        let traceparent = "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01";
        let record = Call::start("bff", "GET", "/v1/runs")
            .for_request("req-1", Some(traceparent))
            .record(&Failure::invalid("状态码 302"));
        assert_eq!(record["level"], 40);
        assert_eq!(record["requestId"], "req-1");
        assert_eq!(record["trace_id"], "4bf92f3577b34da6a3ce929d0e0e4736");
        assert_eq!(record["target"], "bff");
        assert_eq!(record["method"], "GET");
        assert_eq!(record["path"], "/v1/runs");
        assert_eq!(record["error"], "invalid_response");
        assert_eq!(record["err"], "状态码 302");
        assert!(record["time"].is_u64() && record["durationMs"].is_u64());
    }

    #[test]
    fn malformed_client_values_stay_on_one_line() {
        let record = Call::start("bff", "GET", "/v1/runs")
            .for_request("a\"\n{\"level\":60}", Some("not-a-trace"))
            .record(&Failure::invalid("第一行\n第二行"));
        assert_eq!(record.to_string().lines().count(), 1);
        assert!(record.get("trace_id").is_none());
    }

    #[tokio::test]
    async fn transport_error_drops_the_address_and_keeps_the_cause() {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        drop(listener);
        let error = reqwest::Client::builder()
            .no_proxy()
            .build()
            .unwrap()
            .get(format!(
                "http://user:secret@127.0.0.1:{port}/?ticket=secret"
            ))
            .send()
            .await
            .unwrap_err();
        let failure = Failure::from(error);
        assert_eq!(failure.kind, FailureKind::Connect);
        assert!(!failure.reason.contains("secret"), "{}", failure.reason);
        assert!(!failure.reason.is_empty());
    }
}
