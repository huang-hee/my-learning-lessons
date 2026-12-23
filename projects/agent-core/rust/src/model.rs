use std::collections::BTreeMap;

use futures_util::Stream;
use reqwest::{Client, StatusCode, header};
use serde_json::{Value, json};

use crate::{
    config::ModelConfig,
    domain::{Problem, Result},
};

pub enum Part {
    Text(String),
    Done {
        calls: Vec<ModelCall>,
        /// 因为长度上限停下：文字是完整收到的，但模型没有写完。
        truncated: bool,
    },
}

#[derive(Debug, Default)]
pub struct ModelCall {
    pub id: String,
    pub name: String,
    pub arguments: String,
}

impl ModelCall {
    pub fn for_model(&self) -> Value {
        json!({
            "type": "function",
            "id": self.id,
            "function": { "name": self.name, "arguments": self.arguments }
        })
    }
}

pub fn reply<'a>(
    client: &'a Client,
    config: &'a ModelConfig,
    messages: &'a [Value],
    tools: &'a [Value],
) -> impl Stream<Item = Result<Part>> + 'a {
    async_stream::try_stream! {
        let mut request = client
            .post(format!("{}/chat/completions", config.base_url))
            .json(&json!({
                "model": config.name,
                "messages": messages,
                "tools": tools,
                "stream": true,
                "stream_options": {"include_usage": true}
            }));
        if !config.api_key.is_empty() {
            request = request.bearer_auth(&config.api_key);
        }
        let mut response = request
            .send()
            .await
            .map_err(|error| {
                eprintln!("请求模型失败：{error:?}");
                llm_error("无法连接模型服务")
            })?;
        if !response.status().is_success() {
            Err(http_error(&response))?;
        }
        require_event_stream(&response)?;

        let mut parser = SseParser::default();
        let mut calls = BTreeMap::<i64, ModelCall>::new();
        let mut truncated = false;
        let mut size = 0;
        while let Some(chunk) = response.chunk().await.map_err(|error| {
            eprintln!("读取模型的流失败：{error:?}");
            interrupted()
        })? {
            for data in parser.push(&chunk)? {
                if data == "[DONE]" {
                    yield Part::Done { calls: calls.into_values().collect(), truncated };
                    return;
                }
                let chunk = parse_frame(&data)?;
                let choice = &chunk["choices"][0];
                truncated |= choice["finish_reason"] == "length";
                let delta = &choice["delta"];
                size += merge_calls(&mut calls, &delta["tool_calls"]);
                let text = delta["content"].as_str().unwrap_or_default();
                size += text.len();
                if size > MAX_REPLY_BYTES {
                    Err(llm_error("模型的回复过大"))?;
                }
                if !text.is_empty() {
                    yield Part::Text(text.to_owned());
                }
            }
        }
        Err(interrupted())?;
    }
}

/// 200 但返回网页或 JSON：多半是地址填错，或中间的网关返回了错误页。
fn require_event_stream(response: &reqwest::Response) -> Result<()> {
    let content_type = response
        .headers()
        .get(header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .unwrap_or_default();
    let media_type = content_type.split(';').next().unwrap_or_default().trim();
    if media_type.eq_ignore_ascii_case("text/event-stream") {
        return Ok(());
    }
    Err(llm_error(format!(
        "模型服务返回的不是事件流：{content_type}"
    )))
}

fn parse_frame(data: &str) -> Result<Value> {
    let frame: Value = serde_json::from_str(data)
        .or_else(|_| serde_json::from_str(&replace_lone_surrogates(data)))
        .map_err(|_| llm_error("模型返回的 JSON 分片无法解析"))?;
    if !frame.is_object() {
        return Err(llm_error("模型返回的分片不是 JSON 对象"));
    }
    // 已经开始输出之后才出错时，状态码早就发出去了，错误只能放在流里。
    if let Some(error) = frame["error"].as_object() {
        let reason = error
            .get("message")
            .and_then(Value::as_str)
            .unwrap_or("没有说明");
        return Err(llm_error(format!("模型在输出途中报错：{reason}")));
    }
    if !matches!(frame["choices"], Value::Null | Value::Array(_)) {
        return Err(llm_error("模型分片的 choices 必须是数组"));
    }
    Ok(frame)
}

/// 把 JSON 文本里落单的代理项转义换成 `\ufffd`，其余原样保留。
///
/// JSON 可以用 `\ud83d\ude00` 这样的一对转义写一个表情，模型服务有时把两半分在两个分片里。
/// Rust 的字符串必须是合法的 UTF-8，存不下单独的一半，`serde_json` 会拒绝整个分片。
fn replace_lone_surrogates(json: &str) -> String {
    let escape = |at: usize| {
        let digits = json.get(at..at + 6)?.strip_prefix("\\u")?;
        u16::from_str_radix(digits, 16).ok()
    };
    let mut fixed = String::with_capacity(json.len());
    let mut start = 0;
    while let Some(offset) = json[start..].find('\\') {
        let at = start + offset;
        fixed.push_str(&json[start..at]);
        let length = match (escape(at), escape(at + 6)) {
            (Some(0xD800..=0xDBFF), Some(0xDC00..=0xDFFF)) => 12,
            (Some(0xD800..=0xDFFF), _) => {
                fixed.push_str("\\ufffd");
                start = at + 6;
                continue;
            }
            // 反斜杠和它后面的一个字符一起跳过，`\\ud83d` 里的 `\u` 就不会被当成转义。
            _ => 1 + json[at + 1..].chars().next().map_or(0, char::len_utf8),
        };
        fixed.push_str(&json[at..at + length]);
        start = at + length;
    }
    fixed.push_str(&json[start..]);
    fixed
}

/// 合并一个分片里的工具调用，返回新增的参数字节数。
fn merge_calls(calls: &mut BTreeMap<i64, ModelCall>, data: &Value) -> usize {
    let Some(parts) = data.as_array() else {
        return 0;
    };
    let mut added = 0;
    for part in parts {
        let Some(index) = part["index"].as_i64() else {
            continue;
        };
        let call = calls.entry(index).or_default();
        if let Some(id) = part["id"].as_str().filter(|id| !id.is_empty()) {
            call.id = id.into();
        }
        let function = &part["function"];
        if let Some(name) = function["name"].as_str().filter(|name| !name.is_empty()) {
            call.name = name.into();
        }
        if let Some(arguments) = function["arguments"].as_str() {
            call.arguments.push_str(arguments);
            added += arguments.len();
        }
    }
    added
}

fn llm_error(message: impl Into<String>) -> Problem {
    Problem::new("llm_error", message)
}

fn interrupted() -> Problem {
    Problem::new("llm_stream_interrupted", "模型的流在 [DONE] 之前结束")
}

fn http_error(response: &reqwest::Response) -> Problem {
    if response.status() != StatusCode::TOO_MANY_REQUESTS {
        return llm_error(format!("模型服务返回 {}", response.status()));
    }
    let error = Problem::new("llm_rate_limited", "模型服务限流");
    let retry_after = response
        .headers()
        .get(header::RETRY_AFTER)
        .and_then(|value| value.to_str().ok())
        .filter(|text| !text.is_empty() && text.bytes().all(|byte| byte.is_ascii_digit()))
        .and_then(|text| text.parse::<u64>().ok());
    match retry_after {
        Some(seconds) => error.with_details(json!({"retry_after": seconds})),
        None => error,
    }
}

const MAX_FRAME_BYTES: usize = 1024 * 1024;
/// 一次回复的文字和工具参数合计的上限，避免异常的模型服务占满内存。
const MAX_REPLY_BYTES: usize = 4 * 1024 * 1024;

#[derive(Default)]
struct SseParser {
    line: Vec<u8>,
    data: Vec<u8>,
    data_line: bool,
    skip_lf: bool,
}

impl SseParser {
    // 只在完整行上处理字段，HTTP 分片可以切在换行符或 UTF-8 字符内部。
    fn push(&mut self, chunk: &[u8]) -> Result<Vec<String>> {
        let mut messages = Vec::new();
        for &byte in chunk {
            if self.skip_lf {
                self.skip_lf = false;
                if byte == b'\n' {
                    continue;
                }
            }
            if matches!(byte, b'\r' | b'\n') {
                self.finish_line(&mut messages)?;
                self.skip_lf = byte == b'\r';
            } else {
                if self.line.len() == MAX_FRAME_BYTES {
                    return Err(llm_error("模型 SSE 行过长"));
                }
                self.line.push(byte);
            }
        }
        Ok(messages)
    }

    fn finish_line(&mut self, messages: &mut Vec<String>) -> Result<()> {
        if self.line.is_empty() {
            if self.data_line {
                let data = String::from_utf8(std::mem::take(&mut self.data))
                    .map_err(|_| llm_error("模型分片不是有效的 UTF-8"))?;
                messages.push(data);
                self.data_line = false;
            }
        } else if let Some(value) = self.line.strip_prefix(b"data:") {
            let value = value.strip_prefix(b" ").unwrap_or(value);
            if self.data.len() + value.len() + 1 > MAX_FRAME_BYTES {
                return Err(llm_error("模型 SSE 消息过长"));
            }
            if self.data_line {
                self.data.push(b'\n');
            }
            self.data.extend_from_slice(value);
            self.data_line = true;
        }
        self.line.clear();
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn frame_rejects_errors_and_values_of_the_wrong_type() {
        for frame in [
            r#"{"choices":"x"}"#,
            r#"{"choices":{}}"#,
            r#"{"error":{"message":"overloaded"}}"#,
            "[]",
            "1",
        ] {
            assert_eq!(parse_frame(frame).unwrap_err().code, "llm_error");
        }
    }

    #[test]
    fn frame_accepts_usage_and_ignores_unknown_fields() {
        let usage =
            parse_frame(r#"{"choices":[],"usage":{"total_tokens":8},"extra":true}"#).unwrap();
        assert!(usage["choices"].as_array().unwrap().is_empty());
        let text =
            parse_frame(r#"{"choices":[{"delta":{"content":"ok","extra":true}}],"extra":2}"#)
                .unwrap();
        assert_eq!(text["choices"][0]["delta"]["content"], "ok");
        assert!(parse_frame(r#"{"extra":true}"#).is_ok());
        assert!(parse_frame(r#"{"choices":null}"#).is_ok());
    }

    #[test]
    fn lone_surrogate_escapes_are_replaced_and_pairs_are_kept() {
        for (json, text) in [
            (r#""a\ud83d""#, "a\u{fffd}"),
            (r#""\ude00b""#, "\u{fffd}b"),
            (r#""\ud83d\ude00""#, "😀"),
            (r#""\ud83d\ud83d\ude00""#, "\u{fffd}😀"),
            (r#""\\ud83d\ud83d""#, "\\ud83d\u{fffd}"),
            (r#""\ud83d你\n""#, "\u{fffd}你\n"),
        ] {
            let fixed = replace_lone_surrogates(json);
            assert_eq!(serde_json::from_str::<String>(&fixed).unwrap(), text);
        }
    }

    #[test]
    fn sse_accepts_mixed_line_endings_and_split_utf8() {
        let input = "data: 你好\r\ndata: 世界\r\r: ping\ndata: [DONE]\n\n";
        let mut parser = SseParser::default();
        let mut frames = Vec::new();
        for byte in input.as_bytes() {
            frames.extend(parser.push(&[*byte]).unwrap());
        }
        assert_eq!(frames, ["你好\n世界", "[DONE]"]);
    }

    #[test]
    fn tool_fragments_are_joined_by_index() {
        let mut calls = BTreeMap::new();
        merge_calls(
            &mut calls,
            &json!([
                {"index": 2, "id": "b", "function": {"name": "one", "arguments": "{\"x\":"}},
                {"index": 1, "id": "a", "function": {"name": "two", "arguments": "{}"}}
            ]),
        );
        merge_calls(
            &mut calls,
            &json!([{"index": 2, "function": {"arguments": "1}"}}]),
        );
        let calls = calls.into_values().collect::<Vec<_>>();
        assert_eq!(calls[0].id, "a");
        assert_eq!(calls[1].for_model()["function"]["arguments"], "{\"x\":1}");
    }
}
