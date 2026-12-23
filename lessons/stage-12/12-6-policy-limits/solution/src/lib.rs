use std::sync::{
    Arc,
    atomic::{AtomicUsize, Ordering},
};

use tokio::sync::Semaphore;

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
pub struct PolicySidecar {
    used: Arc<AtomicUsize>,
    limit: usize,
}

impl PolicySidecar {
    pub fn new(limit: usize) -> Self {
        Self {
            used: Arc::new(AtomicUsize::new(0)),
            limit,
        }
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
        let counted = self
            .used
            .fetch_update(Ordering::Relaxed, Ordering::Relaxed, |used| {
                (used < self.limit).then(|| used + 1)
            });
        if counted.is_err() {
            return Decision::deny("rate_limited", "当前窗口的动作数量已达上限");
        }
        Decision::Allow
    }

    pub fn reset(&self) {
        self.used.store(0, Ordering::Relaxed);
    }
}

pub fn check_origin(origin: Option<&str>, allowed_origins: &[&str]) -> Decision {
    match origin {
        None => Decision::Allow,
        Some(value) if allowed_origins.contains(&value) => Decision::Allow,
        Some(_) => Decision::deny("origin_denied", "来源不在白名单内"),
    }
}

pub struct ConcurrencyLimiter {
    permits: Semaphore,
}

impl ConcurrencyLimiter {
    pub fn new(limit: usize) -> Self {
        Self {
            permits: Semaphore::new(limit),
        }
    }

    /// 名额由 `_permit` 占着，动作完成、出错或被取消时才归还。
    pub async fn run<T, Fut>(&self, operation: impl FnOnce() -> Fut) -> Result<T, Decision>
    where
        Fut: Future<Output = T>,
    {
        let _permit = self
            .permits
            .try_acquire()
            .map_err(|_| Decision::deny("concurrency_limited", "没有空闲执行名额"))?;
        Ok(operation().await)
    }
}

pub fn check_webhook(
    signature: &str,
    body: &[u8],
    verify: impl FnOnce(&str, &[u8]) -> bool,
) -> Decision {
    if verify(signature, body) {
        Decision::Allow
    } else {
        Decision::deny("signature_invalid", "Webhook 签名校验失败")
    }
}

pub fn trace_context(request_id: &str, run_id: &str) -> String {
    format!("requestId={request_id};runId={run_id}")
}
