use std::time::Duration;

use edge_policy_rust::{
    FixedWindowLimiter, PolicyDecision, RequestContext, RequestLimits, check_content_length,
    check_origin, require_scope, sign_webhook, verify_webhook_signature,
};

#[test]
fn edge_contract_keeps_audit_context_and_policy_codes_stable() {
    let context = RequestContext {
        request_id: "req_contract".into(),
        subject: "user_contract".into(),
        tenant_id: "tenant_contract".into(),
        scopes: vec!["runs:read".into()],
        traceparent: None,
    };
    assert_eq!(context.audit_fields()["requestId"], "req_contract");
    assert_eq!(
        require_scope(&context, "runs:write").code,
        "insufficient_scope"
    );
    assert_eq!(
        check_origin(Some("https://unknown.example"), &[]).decision,
        PolicyDecision::Deny
    );
    assert_eq!(
        check_content_length(Some(2_000_000), RequestLimits::default()).code,
        "body_too_large"
    );
}

#[test]
fn edge_contract_returns_retry_after_and_verifies_webhook_signature() {
    let mut limiter = FixedWindowLimiter::default();
    assert!(
        limiter
            .check("tenant_contract", 600, 1, Duration::from_secs(60))
            .allowed
    );
    let limited = limiter.check("tenant_contract", 600, 1, Duration::from_secs(60));
    assert_eq!(limited.retry_after_seconds, Some(60));

    let body = br#"{"event":"run.completed"}"#;
    let signature = sign_webhook(b"contract-secret", 600, body).expect("secret valid");
    assert!(
        verify_webhook_signature(
            b"contract-secret",
            600,
            body,
            &signature,
            630,
            Duration::from_secs(60),
        )
        .is_allowed()
    );
}
