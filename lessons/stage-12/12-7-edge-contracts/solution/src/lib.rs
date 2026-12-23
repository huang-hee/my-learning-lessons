use std::time::Duration;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct EdgeConfig {
    pub fail_open: bool,
    pub timeout: Duration,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum PolicyResponse {
    Allowed(Duration),
    Denied(Duration),
    Unavailable,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum EdgeError {
    PolicyDenied,
    PolicyUnavailable,
    InvalidAuditContext,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct AuditContext {
    pub request_id: String,
    pub tenant_id: String,
    pub subject_id: String,
}

// #region 策略结果
pub fn handle_policy_result(
    config: &EdgeConfig,
    response: PolicyResponse,
) -> Result<&'static str, EdgeError> {
    match response {
        // 已经拿到的拒绝，来得再晚也要执行
        PolicyResponse::Denied(_) => Err(EdgeError::PolicyDenied),
        PolicyResponse::Allowed(elapsed) if elapsed < config.timeout => Ok("policy_checked"),
        // 到这里只剩没有答复，或允许来得太晚
        PolicyResponse::Allowed(_) | PolicyResponse::Unavailable if config.fail_open => {
            Ok("policy_degraded")
        }
        PolicyResponse::Allowed(_) | PolicyResponse::Unavailable => {
            Err(EdgeError::PolicyUnavailable)
        }
    }
}
// #endregion 策略结果

// #region 退避间隔
pub fn retry_after(attempt: u32) -> Duration {
    let exponent = attempt.min(5);
    Duration::from_millis(100 * 2_u64.pow(exponent))
}
// #endregion 退避间隔

// #region 审计上下文
/// 从 Edge 已鉴权的内部元数据构造审计上下文。
pub fn parse_audit(headers: &[(&str, &str)]) -> Result<AuditContext, EdgeError> {
    let read_id = |name: &str| {
        let mut values = headers
            .iter()
            .filter(|(key, _)| key.eq_ignore_ascii_case(name));
        match (values.next(), values.next()) {
            (Some((_, value)), None) if !value.trim().is_empty() => Ok((*value).to_owned()),
            _ => Err(EdgeError::InvalidAuditContext),
        }
    };

    Ok(AuditContext {
        request_id: read_id("x-request-id")?,
        tenant_id: read_id("x-tenant-id")?,
        subject_id: read_id("x-subject-id")?,
    })
}
// #endregion 审计上下文
