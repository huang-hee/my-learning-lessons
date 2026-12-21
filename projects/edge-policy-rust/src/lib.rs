use std::{
    collections::HashMap,
    time::{Duration, SystemTime, UNIX_EPOCH},
};

use hmac::{Hmac, Mac};
use serde::{Deserialize, Serialize};
use sha2::Sha256;

pub type HmacSha256 = Hmac<Sha256>;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RequestContext {
    pub request_id: String,
    #[serde(rename = "subjectId")]
    pub subject: String,
    pub tenant_id: String,
    #[serde(default)]
    pub scopes: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub traceparent: Option<String>,
}

impl RequestContext {
    pub fn has_scope(&self, required: &str) -> bool {
        self.scopes.iter().any(|scope| scope == required)
    }

    pub fn audit_fields(&self) -> serde_json::Value {
        serde_json::json!({
            "requestId": self.request_id,
            "subjectId": self.subject,
            "tenantId": self.tenant_id,
            "traceparent": self.traceparent,
        })
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PolicyDecision {
    Allow,
    Deny,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PolicyResult {
    pub decision: PolicyDecision,
    pub code: &'static str,
    pub reason: &'static str,
}

impl PolicyResult {
    pub const fn allow() -> Self {
        Self {
            decision: PolicyDecision::Allow,
            code: "allowed",
            reason: "策略允许",
        }
    }

    pub const fn deny(code: &'static str, reason: &'static str) -> Self {
        Self {
            decision: PolicyDecision::Deny,
            code,
            reason,
        }
    }

    pub fn is_allowed(self) -> bool {
        self.decision == PolicyDecision::Allow
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct RequestLimits {
    pub max_body_bytes: usize,
    pub max_header_bytes: usize,
}

impl Default for RequestLimits {
    fn default() -> Self {
        Self {
            max_body_bytes: 1024 * 1024,
            max_header_bytes: 32 * 1024,
        }
    }
}

pub fn check_content_length(content_length: Option<u64>, limits: RequestLimits) -> PolicyResult {
    match content_length {
        Some(size) if size > limits.max_body_bytes as u64 => {
            PolicyResult::deny("body_too_large", "请求体超过大小限制")
        }
        _ => PolicyResult::allow(),
    }
}

pub fn check_header_bytes(header_bytes: usize, limits: RequestLimits) -> PolicyResult {
    if header_bytes > limits.max_header_bytes {
        PolicyResult::deny("headers_too_large", "请求头超过大小限制")
    } else {
        PolicyResult::allow()
    }
}

pub fn check_origin(origin: Option<&str>, allowed_origins: &[String]) -> PolicyResult {
    match origin {
        None => PolicyResult::allow(),
        Some(value) if allowed_origins.iter().any(|allowed| allowed == value) => {
            PolicyResult::allow()
        }
        Some(_) => PolicyResult::deny("origin_denied", "来源不在白名单内"),
    }
}

pub fn require_scope(context: &RequestContext, scope: &str) -> PolicyResult {
    if context.has_scope(scope) {
        PolicyResult::allow()
    } else {
        PolicyResult::deny("insufficient_scope", "调用方缺少所需权限")
    }
}

pub fn require_same_tenant(context: &RequestContext, resource_tenant: &str) -> PolicyResult {
    if context.tenant_id == resource_tenant {
        PolicyResult::allow()
    } else {
        PolicyResult::deny("tenant_mismatch", "资源不属于当前租户")
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct RateLimitDecision {
    pub allowed: bool,
    pub remaining: u32,
    pub retry_after_seconds: Option<u64>,
}

#[derive(Debug, Clone, Copy)]
struct Window {
    started_at: u64,
    count: u32,
}

#[derive(Debug, Default)]
pub struct FixedWindowLimiter {
    windows: HashMap<String, Window>,
}

impl FixedWindowLimiter {
    pub fn check(
        &mut self,
        key: &str,
        now: u64,
        limit: u32,
        window: Duration,
    ) -> RateLimitDecision {
        let window_seconds = window.as_secs().max(1);
        if limit == 0 {
            return RateLimitDecision {
                allowed: false,
                remaining: 0,
                retry_after_seconds: Some(window_seconds),
            };
        }
        let start = now - (now % window_seconds);
        let entry = self.windows.entry(key.to_owned()).or_insert(Window {
            started_at: start,
            count: 0,
        });
        if entry.started_at != start {
            entry.started_at = start;
            entry.count = 0;
        }
        if entry.count >= limit {
            return RateLimitDecision {
                allowed: false,
                remaining: 0,
                retry_after_seconds: Some(start + window_seconds - now),
            };
        }
        entry.count += 1;
        RateLimitDecision {
            allowed: true,
            remaining: limit.saturating_sub(entry.count),
            retry_after_seconds: None,
        }
    }

    pub fn check_now(&mut self, key: &str, limit: u32, window: Duration) -> RateLimitDecision {
        self.check(key, unix_seconds(), limit, window)
    }
}

pub fn unix_seconds() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}

pub fn verify_webhook_signature(
    secret: &[u8],
    timestamp: u64,
    body: &[u8],
    header_value: &str,
    now: u64,
    tolerance: Duration,
) -> PolicyResult {
    if secret.is_empty() {
        return PolicyResult::deny("signature_config_invalid", "Webhook secret 不能为空");
    }
    let age = now.abs_diff(timestamp);
    if age > tolerance.as_secs() {
        return PolicyResult::deny("signature_expired", "Webhook 签名已超出时间窗口");
    }
    let Some(hex_signature) = header_value.strip_prefix("sha256=") else {
        return PolicyResult::deny("signature_invalid", "Webhook 签名格式不正确");
    };
    let Ok(expected) = hex::decode(hex_signature) else {
        return PolicyResult::deny("signature_invalid", "Webhook 签名不是有效十六进制");
    };
    let Ok(mut mac) = HmacSha256::new_from_slice(secret) else {
        return PolicyResult::deny("signature_config_invalid", "Webhook secret 无效");
    };
    mac.update(timestamp.to_string().as_bytes());
    mac.update(b".");
    mac.update(body);
    if mac.verify_slice(&expected).is_ok() {
        PolicyResult::allow()
    } else {
        PolicyResult::deny("signature_invalid", "Webhook 签名校验失败")
    }
}

pub fn sign_webhook(secret: &[u8], timestamp: u64, body: &[u8]) -> Result<String, &'static str> {
    if secret.is_empty() {
        return Err("Webhook secret 不能为空");
    }
    let Ok(mut mac) = HmacSha256::new_from_slice(secret) else {
        return Err("Webhook secret 无效");
    };
    mac.update(timestamp.to_string().as_bytes());
    mac.update(b".");
    mac.update(body);
    Ok(format!(
        "sha256={}",
        hex::encode(mac.finalize().into_bytes())
    ))
}

mod hex {
    pub fn encode(bytes: impl AsRef<[u8]>) -> String {
        const TABLE: &[u8; 16] = b"0123456789abcdef";
        bytes
            .as_ref()
            .iter()
            .flat_map(|byte| {
                [
                    TABLE[(byte >> 4) as usize] as char,
                    TABLE[(byte & 0x0f) as usize] as char,
                ]
            })
            .collect()
    }

    pub fn decode(value: &str) -> Result<Vec<u8>, ()> {
        if !value.len().is_multiple_of(2) {
            return Err(());
        }
        let bytes = value.as_bytes();
        let mut decoded = Vec::with_capacity(bytes.len() / 2);
        for index in (0..bytes.len()).step_by(2) {
            let high = digit(bytes[index])?;
            let low = digit(bytes[index + 1])?;
            decoded.push((high << 4) | low);
        }
        Ok(decoded)
    }

    fn digit(value: u8) -> Result<u8, ()> {
        match value {
            b'0'..=b'9' => Ok(value - b'0'),
            b'a'..=b'f' => Ok(value - b'a' + 10),
            b'A'..=b'F' => Ok(value - b'A' + 10),
            _ => Err(()),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn context() -> RequestContext {
        RequestContext {
            request_id: "req_1".into(),
            subject: "user_1".into(),
            tenant_id: "tenant_1".into(),
            scopes: vec!["runs:read".into(), "runs:write".into()],
            traceparent: Some("00-trace-span-01".into()),
        }
    }

    #[test]
    fn request_context_exposes_audit_fields_and_scope_checks() {
        let context = context();
        assert!(context.has_scope("runs:read"));
        assert!(!context.has_scope("runs:admin"));
        assert_eq!(context.audit_fields()["tenantId"], "tenant_1");
    }

    #[test]
    fn request_policy_rejects_oversized_body_and_unknown_origin() {
        let limits = RequestLimits {
            max_body_bytes: 10,
            ..Default::default()
        };
        assert_eq!(
            check_content_length(Some(11), limits).code,
            "body_too_large"
        );
        assert!(
            check_origin(
                Some("https://evil.example"),
                &["https://app.example".into()]
            )
            .decision
                == PolicyDecision::Deny
        );
    }

    #[test]
    fn fixed_window_limiter_allows_limit_then_returns_retry_after() {
        let mut limiter = FixedWindowLimiter::default();
        let first = limiter.check("tenant_1", 120, 2, Duration::from_secs(60));
        let second = limiter.check("tenant_1", 120, 2, Duration::from_secs(60));
        let third = limiter.check("tenant_1", 120, 2, Duration::from_secs(60));
        assert!(first.allowed && second.allowed);
        assert_eq!(second.remaining, 0);
        assert!(!third.allowed);
        assert_eq!(third.retry_after_seconds, Some(60));
        assert!(
            limiter
                .check("tenant_1", 180, 2, Duration::from_secs(60))
                .allowed
        );
    }

    #[test]
    fn webhook_signature_requires_fresh_timestamp_and_valid_hmac() {
        let body = br#"{"runId":"run_1"}"#;
        let signature = sign_webhook(b"secret", 1_000, body).expect("secret valid");
        assert!(
            verify_webhook_signature(
                b"secret",
                1_000,
                body,
                &signature,
                1_030,
                Duration::from_secs(60)
            )
            .is_allowed()
        );
        assert_eq!(
            verify_webhook_signature(
                b"secret",
                1_000,
                body,
                &signature,
                1_061,
                Duration::from_secs(60)
            )
            .code,
            "signature_expired"
        );
        assert_eq!(
            verify_webhook_signature(
                b"wrong",
                1_000,
                body,
                &signature,
                1_030,
                Duration::from_secs(60)
            )
            .code,
            "signature_invalid"
        );
    }

    #[test]
    fn invalid_limiter_and_webhook_configuration_fail_closed() {
        let mut limiter = FixedWindowLimiter::default();
        let limited = limiter.check("tenant_1", 120, 0, Duration::from_secs(60));
        assert!(!limited.allowed);
        assert_eq!(limited.remaining, 0);
        assert_eq!(limited.retry_after_seconds, Some(60));
        assert_eq!(
            verify_webhook_signature(
                &[],
                1_000,
                b"body",
                "sha256=00",
                1_000,
                Duration::from_secs(60)
            )
            .code,
            "signature_config_invalid"
        );
        assert_eq!(
            sign_webhook(&[], 1_000, b"body"),
            Err("Webhook secret 不能为空")
        );
    }

    #[test]
    fn scope_and_tenant_policies_return_stable_codes() {
        let context = context();
        assert_eq!(
            require_scope(&context, "runs:admin").code,
            "insufficient_scope"
        );
        assert_eq!(
            require_same_tenant(&context, "tenant_2").code,
            "tenant_mismatch"
        );
        assert!(require_same_tenant(&context, "tenant_1").is_allowed());
    }
}
