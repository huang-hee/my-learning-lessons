use std::sync::{atomic::{AtomicUsize, Ordering}, Arc};
#[derive(Clone, Debug, PartialEq)] pub enum Decision { Allow, Deny { code: &'static str, reason: &'static str } }
#[derive(Clone)] pub struct PolicySidecar { budget: Arc<AtomicUsize>, limit: usize }
impl PolicySidecar {
    pub fn new(limit: usize) -> Self { Self { budget: Arc::new(AtomicUsize::new(0)), limit } }
    pub fn check(&self, method: &str, path: &str, role: &str, body_bytes: usize) -> Decision {
        if method != "POST" || path != "/v1/actions" { return Decision::Deny { code:"method_not_allowed", reason:"动作只接受 POST /v1/actions" }; }
        if role != "operator" && role != "admin" { return Decision::Deny { code:"insufficient_scope", reason:"当前身份没有执行动作的权限" }; }
        if body_bytes > 1024 { return Decision::Deny { code:"body_too_large", reason:"请求体超过 1 KiB" }; }
        let used = self.budget.fetch_add(1, Ordering::SeqCst) + 1;
        if used > self.limit { return Decision::Deny { code:"rate_limited", reason:"短时间内的动作数量超过限额" }; }
        Decision::Deny { code:"policy_missing", reason:"策略尚未接入" }
    }
    pub fn reset(&self) { self.budget.store(0, Ordering::SeqCst); }
}
pub fn verify_webhook_signature(signature: &str, body: &str) -> bool { signature == format!("mock-sha256:{}", body.len()) }
pub fn trace_context(request_id: &str, run_id: &str) -> String { format!("requestId={request_id};runId={run_id}") }
