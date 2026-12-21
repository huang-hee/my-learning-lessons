use lesson_12_7_edge_contracts::{handle_policy_result,parse_audit,retry_after,AuditContext,EdgeConfig,EdgeError};
use std::time::Duration;
#[test] fn healthy_policy_is_recorded(){ let c=EdgeConfig{fail_open:false,timeout:Duration::from_millis(100)}; assert_eq!(handle_policy_result(&c,true),Ok("policy_checked")); }
#[test] fn unavailable_policy_fails_closed(){ let c=EdgeConfig{fail_open:false,timeout:Duration::from_millis(100)}; assert_eq!(handle_policy_result(&c,false),Err(EdgeError::PolicyUnavailable)); }
#[test] fn explicit_degrade_is_visible(){ let c=EdgeConfig{fail_open:true,timeout:Duration::from_millis(100)}; assert_eq!(handle_policy_result(&c,false),Ok("policy_degraded")); }
#[test] fn retry_backoff_grows(){ assert_eq!(retry_after(0),Duration::from_millis(100)); assert_eq!(retry_after(2),Duration::from_millis(400)); }
#[test] fn audit_context_requires_three_ids(){ let c=parse_audit(&[("x-request-id","r"),("x-tenant-id","t"),("x-subject-id","s")]).unwrap(); assert_eq!(c,AuditContext{request_id:"r".into(),tenant_id:"t".into(),subject_id:"s".into()}); }
#[test] fn missing_audit_id_is_rejected(){ assert!(parse_audit(&[("x-request-id","r")]).is_err()); }
