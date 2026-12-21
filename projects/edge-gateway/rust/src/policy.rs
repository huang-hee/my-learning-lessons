use axum::http::{HeaderMap, Method, StatusCode, header};
use reqwest::{Client, Url, redirect};
use serde::{Deserialize, Serialize};
use serde_json::json;
use tokio::sync::Semaphore;

use crate::config::Config;

const MAX_RESPONSE_BYTES: usize = 64 * 1024;

pub struct PolicyClient {
    url: Option<Url>,
    client: Client,
    in_flight: Semaphore,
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

impl PolicyClient {
    pub fn new(config: &Config) -> Self {
        Self {
            url: config.policy_url.clone(),
            client: Client::builder()
                .timeout(config.policy_timeout)
                .redirect(redirect::Policy::none())
                .build()
                .expect("固定的策略客户端配置必须有效"),
            in_flight: Semaphore::new(config.policy_max_in_flight),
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
        let mut response = request.send().await.map_err(map_transport_error)?;
        let status = response.status();
        match status {
            StatusCode::GATEWAY_TIMEOUT | StatusCode::REQUEST_TIMEOUT => {
                return Err(PolicyError::Timeout);
            }
            StatusCode::OK
            | StatusCode::FORBIDDEN
            | StatusCode::PAYLOAD_TOO_LARGE
            | StatusCode::TOO_MANY_REQUESTS => {}
            _ => return Err(PolicyError::Unavailable),
        }

        let mut body = Vec::new();
        while let Some(chunk) = response.chunk().await.map_err(map_transport_error)? {
            if body.len() + chunk.len() > MAX_RESPONSE_BYTES {
                return Err(PolicyError::Unavailable);
            }
            body.extend_from_slice(&chunk);
        }
        let result = serde_json::from_slice::<PolicyResponse>(&body)
            .map_err(|_| PolicyError::Unavailable)?;
        if result.code.is_empty() || result.reason.is_empty() || !result.audit.matches(context) {
            return Err(PolicyError::Unavailable);
        }
        match (status, result.decision, result.code.as_str()) {
            (StatusCode::OK, Decision::Allow, "allowed") => Ok(()),
            (StatusCode::OK | StatusCode::FORBIDDEN, Decision::Deny, _) => {
                Err(PolicyError::Denied(result.code))
            }
            (StatusCode::PAYLOAD_TOO_LARGE, Decision::Deny, "body_too_large") => {
                Err(PolicyError::BodyTooLarge(result.code))
            }
            (StatusCode::TOO_MANY_REQUESTS, Decision::Deny, "rate_limited") => Err(
                PolicyError::RateLimited(result.retry_after_seconds.unwrap_or(1)),
            ),
            _ => Err(PolicyError::Unavailable),
        }
    }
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

fn map_transport_error(error: reqwest::Error) -> PolicyError {
    if error.is_timeout() {
        PolicyError::Timeout
    } else {
        PolicyError::Unavailable
    }
}
