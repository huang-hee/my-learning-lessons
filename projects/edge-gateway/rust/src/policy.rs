use axum::{
    body::Bytes,
    http::{HeaderMap, Method, StatusCode, header},
};
use reqwest::{Client, RequestBuilder, Url, redirect};
use serde::{Deserialize, Serialize};
use serde_json::json;
use tokio::sync::Semaphore;

use crate::{
    config::Config,
    upstream::{Call, Failure, FailureKind},
};

const TARGET: &str = "policy";
const MAX_RESPONSE_BYTES: usize = 64 * 1024;
/// Webhook 验签在鉴权之前执行，任何人都能触发，所以单独限制，不与业务请求共用名额。
const WEBHOOK_MAX_IN_FLIGHT: usize = 8;

pub struct PolicyClient {
    url: Option<Url>,
    client: Client,
    in_flight: Semaphore,
    webhook_in_flight: Semaphore,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EdgeContext {
    pub request_id: String,
    pub tenant_id: String,
    pub subject_id: String,
    pub scopes: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub traceparent: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub run_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub idempotency_key: Option<String>,
    /// 凭据的过期时间，Unix 秒。BFF 用它结束凭据过期后仍开着的实时连接。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub credential_expires_at: Option<u64>,
}

pub struct PolicyTarget<'a> {
    pub operation: &'static str,
    pub resource_type: &'static str,
    pub resource_id: &'a str,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PolicyResponse {
    decision: Decision,
    code: String,
    reason: String,
    retry_after_seconds: Option<u64>,
    audit: Audit,
}

#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
enum Decision {
    Allow,
    Deny,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Audit {
    request_id: String,
    tenant_id: String,
    subject_id: String,
    traceparent: Option<String>,
}

impl Audit {
    fn matches(&self, context: &EdgeContext) -> bool {
        self.request_id == context.request_id
            && self.tenant_id == context.tenant_id
            && self.subject_id == context.subject_id
            && self.traceparent == context.traceparent
    }
}

pub enum PolicyError {
    InvalidMetadata,
    Denied(String),
    BodyTooLarge(String),
    RateLimited(u64),
    Unavailable,
    Timeout,
}

impl From<Failure> for PolicyError {
    fn from(failure: Failure) -> Self {
        match failure.kind {
            FailureKind::Timeout => Self::Timeout,
            _ => Self::Unavailable,
        }
    }
}

pub enum WebhookVerificationError {
    InvalidSignature,
    Replay,
    BodyTooLarge,
    Policy(PolicyError),
}

impl PolicyClient {
    pub fn new(config: &Config) -> Self {
        Self {
            url: config.policy_url.clone(),
            client: Client::builder()
                .timeout(config.policy_timeout)
                // 请求里有用户和租户身份，不能按 HTTP_PROXY 等环境变量发给代理
                .no_proxy()
                .redirect(redirect::Policy::none())
                .build()
                .expect("固定的策略客户端配置必须有效"),
            in_flight: Semaphore::new(config.policy_max_in_flight),
            webhook_in_flight: Semaphore::new(WEBHOOK_MAX_IN_FLIGHT),
        }
    }

    pub async fn check(
        &self,
        context: &EdgeContext,
        target: PolicyTarget<'_>,
        method: Method,
        path: &str,
        headers: &HeaderMap,
    ) -> Result<(), PolicyError> {
        let url = self.url.as_ref().ok_or(PolicyError::Unavailable)?;
        let origin = header_value(headers, header::ORIGIN)?;
        let content_length = header_value(headers, header::CONTENT_LENGTH)?
            .map(str::parse::<u64>)
            .transpose()
            .map_err(|_| PolicyError::InvalidMetadata)?;
        let _permit = self
            .in_flight
            .try_acquire()
            .map_err(|_| PolicyError::Unavailable)?;
        let mut request = self
            .client
            .post(url.clone())
            .header("x-request-id", &context.request_id)
            .json(&json!({
                "operation": target.operation,
                "resource": {
                    "type": target.resource_type,
                    "id": target.resource_id,
                    "tenantId": context.tenant_id,
                },
                "context": context,
                "request": {
                    "method": method.as_str(),
                    "path": path,
                    "origin": origin,
                    "contentLength": content_length,
                },
            }));
        if let Some(traceparent) = &context.traceparent {
            request = request.header("traceparent", traceparent);
        }
        let call = Call::start(TARGET, "POST", url.path())
            .for_request(&context.request_id, context.traceparent.as_deref());
        decide(request, context).await.unwrap_or_else(|failure| {
            call.log(&failure);
            Err(failure.into())
        })
    }

    pub async fn verify_webhook(
        &self,
        request_id: &str,
        headers: &HeaderMap,
        body: Bytes,
    ) -> Result<(), WebhookVerificationError> {
        use WebhookVerificationError as Error;

        let verify_url = self
            .url
            .as_ref()
            .ok_or(Error::Policy(PolicyError::Unavailable))?;
        let mut verify_url = verify_url.clone();
        verify_url.set_path("/internal/webhook/verify");
        verify_url.set_query(None);
        verify_url.set_fragment(None);

        let mut request = self
            .client
            .post(verify_url.clone())
            .header("x-request-id", request_id)
            .body(body);
        for name in ["x-webhook-timestamp", "x-webhook-signature"] {
            let value = header_value(headers, header::HeaderName::from_static(name))
                .map_err(|_| Error::InvalidSignature)?
                .ok_or(Error::InvalidSignature)?;
            request = request.header(name, value);
        }
        let _permit = self
            .webhook_in_flight
            .try_acquire()
            .map_err(|_| Error::Policy(PolicyError::Unavailable))?;
        let call = Call::start(TARGET, "POST", verify_url.path()).for_request(request_id, None);
        let failure = match request.send().await {
            Ok(response) => match response.status() {
                StatusCode::OK => return Ok(()),
                StatusCode::UNAUTHORIZED => return Err(Error::InvalidSignature),
                StatusCode::CONFLICT => return Err(Error::Replay),
                StatusCode::PAYLOAD_TOO_LARGE => return Err(Error::BodyTooLarge),
                status => unexpected_status(status),
            },
            Err(error) => error.into(),
        };
        call.log(&failure);
        Err(Error::Policy(failure.into()))
    }
}

/// 外层的错误表示没有拿到可信的策略结论，内层是边车明确给出的结论。
async fn decide(
    request: RequestBuilder,
    context: &EdgeContext,
) -> Result<Result<(), PolicyError>, Failure> {
    let mut response = request.send().await?;
    let status = response.status();
    if !matches!(
        status,
        StatusCode::OK
            | StatusCode::FORBIDDEN
            | StatusCode::PAYLOAD_TOO_LARGE
            | StatusCode::TOO_MANY_REQUESTS
    ) {
        return Err(unexpected_status(status));
    }
    let mut body = Vec::new();
    while let Some(chunk) = response.chunk().await? {
        if body.len() + chunk.len() > MAX_RESPONSE_BYTES {
            return Err(Failure::invalid(format!(
                "响应超过 {MAX_RESPONSE_BYTES} 字节"
            )));
        }
        body.extend_from_slice(&chunk);
    }
    // 不写 serde 的错误原文，它可能引用响应里的内容
    let result = serde_json::from_slice::<PolicyResponse>(&body)
        .map_err(|_| Failure::invalid("响应不是约定的 JSON"))?;
    if result.code.is_empty() || result.reason.is_empty() {
        return Err(Failure::invalid("响应缺少 code 或 reason"));
    }
    if !result.audit.matches(context) {
        return Err(Failure::invalid("审计上下文与请求不一致"));
    }
    match (status, result.decision, result.code.as_str()) {
        (StatusCode::OK, Decision::Allow, "allowed") => Ok(Ok(())),
        (StatusCode::OK | StatusCode::FORBIDDEN, Decision::Deny, _) => {
            Ok(Err(PolicyError::Denied(result.code)))
        }
        (StatusCode::PAYLOAD_TOO_LARGE, Decision::Deny, "body_too_large") => {
            Ok(Err(PolicyError::BodyTooLarge(result.code)))
        }
        (StatusCode::TOO_MANY_REQUESTS, Decision::Deny, "rate_limited") => Ok(Err(
            PolicyError::RateLimited(result.retry_after_seconds.unwrap_or(1)),
        )),
        _ => Err(Failure::invalid(format!(
            "状态码 {} 与策略结论不一致",
            status.as_u16()
        ))),
    }
}

fn unexpected_status(status: StatusCode) -> Failure {
    let kind = match status {
        StatusCode::REQUEST_TIMEOUT | StatusCode::GATEWAY_TIMEOUT => FailureKind::Timeout,
        _ => FailureKind::InvalidResponse,
    };
    Failure::new(kind, format!("状态码 {}", status.as_u16()))
}

fn header_value(
    headers: &HeaderMap,
    name: header::HeaderName,
) -> Result<Option<&str>, PolicyError> {
    let all_values = headers.get_all(name);
    let mut values = all_values.iter();
    let value = values.next();
    if values.next().is_some() {
        return Err(PolicyError::InvalidMetadata);
    }
    value
        .map(|value| value.to_str().map_err(|_| PolicyError::InvalidMetadata))
        .transpose()
}
