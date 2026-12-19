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
    Done(Vec<ModelCall>),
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
            .map_err(|_| llm_error("无法连接模型服务"))?;
        if !response.status().is_success() {
            Err(http_error(&response))?;
        }

        let mut parser = SseParser::default();
        let mut calls = BTreeMap::<i64, ModelCall>::new();
        while let Some(chunk) = response.chunk().await.map_err(|_| interrupted())? {
            for data in parser.push(&chunk)? {
                if data == "[DONE]" {
                    yield Part::Done(calls.into_values().collect());
                    return;
                }
                let chunk = parse_frame(&data)?;
                let delta = &chunk["choices"][0]["delta"];
                merge_calls(&mut calls, &delta["tool_calls"]);
                if let Some(text) = delta["content"].as_str().filter(|text| !text.is_empty()) {
                    yield Part::Text(text.to_owned());
                }
            }
        }
        Err(interrupted())?;
    }
}

fn parse_frame(data: &str) -> Result<Value> {
    let frame: Value =
        serde_json::from_str(data).map_err(|_| llm_error("模型返回的 JSON 分片无法解析"))?;
    if frame
        .get("choices")
        .is_some_and(|choices| !choices.is_array())
    {
        return Err(llm_error("模型分片的 choices 必须是数组"));
    }
    Ok(frame)
}

fn merge_calls(calls: &mut BTreeMap<i64, ModelCall>, data: &Value) {
    let Some(parts) = data.as_array() else {
        return;
    };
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
        }
    }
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
    fn frame_rejects_choices_with_the_wrong_type() {
        for frame in [
            r#"{"choices":"x"}"#,
            r#"{"choices":{}}"#,
            r#"{"choices":null}"#,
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
