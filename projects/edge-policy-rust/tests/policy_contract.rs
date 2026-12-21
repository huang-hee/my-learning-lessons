use std::time::Duration;

use edge_policy_rust::{
    FixedWindowLimiter, PolicyDecision, RequestContext, RequestLimits, WebhookReplayGuard,
    check_content_length, check_origin, require_scope, sign_webhook, verify_webhook_signature,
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

#[test]
fn webhook_replay_requires_a_valid_signature_and_ignores_hexadecimal_case() {
    let mut guard = WebhookReplayGuard::new(Duration::from_secs(60), 1);
    let secret = b"contract-secret";
    let body = b"{\"message\": \"test\"}\n";
    let signature = sign_webhook(secret, 1_000, body).unwrap();
    let uppercase = format!("sha256={}", signature[7..].to_ascii_uppercase());

    assert_eq!(
        guard
            .verify(secret, 1_000, b"modified", &signature, 1_000)
            .code,
        "signature_invalid"
    );
    assert!(
        guard
            .verify(secret, 1_000, body, &signature, 1_000)
            .is_allowed()
    );
    assert_eq!(
        guard.verify(secret, 1_000, body, &signature, 1_000).code,
        "signature_replayed"
    );
    assert_eq!(
        guard.verify(secret, 1_000, body, &uppercase, 1_000).code,
        "signature_replayed"
    );
    assert_eq!(
        guard
            .verify(secret, 1_000, b"modified", &signature, 1_000)
            .code,
        "signature_invalid"
    );
}

#[test]
fn webhook_replay_keeps_future_signatures_until_their_full_window_expires() {
    let mut guard = WebhookReplayGuard::new(Duration::from_secs(60), 1);
    let secret = b"contract-secret";
    let body = b"future delivery";
    let future = sign_webhook(secret, 1_060, body).unwrap();
    let next_body = b"next delivery";
    let next = sign_webhook(secret, 1_120, next_body).unwrap();

    assert!(
        guard
            .verify(secret, 1_060, body, &future, 1_000)
            .is_allowed()
    );
    assert_eq!(
        guard.verify(secret, 1_120, next_body, &next, 1_120).code,
        "signature_cache_full"
    );
    assert_eq!(
        guard.verify(secret, 1_060, body, &future, 1_120).code,
        "signature_replayed"
    );
    assert!(
        guard
            .verify(secret, 1_120, next_body, &next, 1_121)
            .is_allowed()
    );
    assert_eq!(
        guard.verify(secret, 1_060, body, &future, 1_121).code,
        "signature_expired"
    );
    assert_eq!(
        guard.verify(secret, 1_060, body, &future, 1_120).code,
        "signature_clock_invalid"
    );
}
