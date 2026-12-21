use std::time::Duration;
#[derive(Clone, Debug, PartialEq)] pub struct EdgeConfig { pub fail_open: bool, pub timeout: Duration }
#[derive(Clone, Debug, PartialEq)] pub enum EdgeError { Unauthorized, RateLimited(u64), PolicyUnavailable }
#[derive(Clone, Debug, PartialEq)] pub struct AuditContext { pub request_id: String, pub tenant_id: String, pub subject_id: String }
pub fn handle_policy_result(config: &EdgeConfig, available: bool) -> Result<&'static str, EdgeError> {
    if available { return Err(EdgeError::PolicyUnavailable); }
    if config.fail_open { Ok("policy_degraded") } else { Err(EdgeError::PolicyUnavailable) }
}
pub fn retry_after(attempt: u32) -> Duration { Duration::from_millis(100 * 2_u64.pow(attempt.min(5))) }
pub fn parse_audit(headers: &[(&str, &str)]) -> Result<AuditContext, EdgeError> {
    let get = |name: &str| headers.iter().find(|(key, _)| *key == name).map(|(_, value)| (*value).to_string());
    Ok(AuditContext { request_id:get("x-request-id").ok_or(EdgeError::Unauthorized)?, tenant_id:get("x-tenant-id").ok_or(EdgeError::Unauthorized)?, subject_id:get("x-subject-id").ok_or(EdgeError::Unauthorized)? })
}
