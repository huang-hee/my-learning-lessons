use lesson_12_6_policy_limits::{verify_webhook_signature,trace_context,Decision,PolicySidecar};
#[test] fn operator_can_post_action(){ assert_eq!(PolicySidecar::new(2).check("POST","/v1/actions","operator",20),Decision::Allow); }
#[test] fn reader_is_denied(){ assert!(matches!(PolicySidecar::new(2).check("POST","/v1/actions","reader",20),Decision::Deny{code:"insufficient_scope",..})); }
#[test] fn body_limit_is_enforced(){ assert!(matches!(PolicySidecar::new(2).check("POST","/v1/actions","operator",1025),Decision::Deny{code:"body_too_large",..})); }
#[test] fn rate_limit_has_reason(){ let p=PolicySidecar::new(1); let _=p.check("POST","/v1/actions","operator",20); assert!(matches!(p.check("POST","/v1/actions","operator",20),Decision::Deny{code:"rate_limited",..})); }
#[test] fn webhook_signature_is_checked(){ assert!(verify_webhook_signature("mock-sha256:4","ping")); assert!(!verify_webhook_signature("mock-sha256:3","ping")); }
#[test] fn trace_context_keeps_ids(){ assert_eq!(trace_context("req-1","run-2"),"requestId=req-1;runId=run-2"); }
