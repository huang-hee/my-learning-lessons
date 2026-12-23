#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Decision {
    Allow,
    Deny {
        code: &'static str,
        reason: &'static str,
    },
}

impl Decision {
    pub fn deny(code: &'static str, reason: &'static str) -> Self {
        Self::Deny { code, reason }
    }
}

#[derive(Clone)]
pub struct PolicySidecar;

impl PolicySidecar {
    pub fn new(_limit: usize) -> Self {
        Self
    }

    pub fn check(&self, method: &str, path: &str, role: &str, body_bytes: usize) -> Decision {
        if method != "POST" || path != "/v1/actions" {
            return Decision::deny("method_not_allowed", "动作只接受 POST /v1/actions");
        }
        if role != "operator" && role != "admin" {
            return Decision::deny("insufficient_scope", "当前身份没有执行动作的权限");
        }
        if body_bytes > 1024 {
            return Decision::deny("body_too_large", "请求体超过 1 KiB");
        }
        Decision::Allow
    }

    pub fn reset(&self) {}
}

pub fn check_origin(_origin: Option<&str>, _allowed_origins: &[&str]) -> Decision {
    Decision::deny("policy_missing", "来源策略尚未接入")
}

pub struct ConcurrencyLimiter;

impl ConcurrencyLimiter {
    pub fn new(_limit: usize) -> Self {
        Self
    }

    pub async fn run<T, Fut>(&self, _operation: impl FnOnce() -> Fut) -> Result<T, Decision>
    where
        Fut: Future<Output = T>,
    {
        Err(Decision::deny("policy_missing", "并发策略尚未接入"))
    }
}

pub fn check_webhook(
    _signature: &str,
    _body: &[u8],
    _verify: impl FnOnce(&str, &[u8]) -> bool,
) -> Decision {
    Decision::deny("policy_missing", "Webhook 验签策略尚未接入")
}

pub fn trace_context(_request_id: &str, _run_id: &str) -> String {
    String::new()
}
