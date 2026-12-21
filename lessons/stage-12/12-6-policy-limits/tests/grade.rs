use std::{sync::mpsc, thread, time::Duration};

use lesson_12_6_policy_limits::{
    ConcurrencyLimiter, Decision, PolicySidecar, check_origin, check_webhook, trace_context,
};

fn expect_deny(actual: Decision, expected_code: &str, request: &str) {
    match actual {
        Decision::Deny { code, reason } if code == expected_code && !reason.trim().is_empty() => {}
        _ => panic!(
            "{request}没有得到对应的拒绝结果\n期望：{expected_code} 和非空原因\n实际：{actual:?}"
        ),
    }
}

fn expect_allow(actual: Decision, request: &str) {
    if actual != Decision::Allow {
        panic!("{request}未被允许\n期望：Allow\n实际：{actual:?}");
    }
}

#[test]
fn operator_can_post_action() {
    let policy = PolicySidecar::new(2);
    for role in ["operator", "admin"] {
        expect_allow(policy.check("POST", "/v1/actions", role, 20), role);
    }
}

#[test]
fn invalid_action_is_denied() {
    let policy = PolicySidecar::new(1);
    expect_deny(
        policy.check("POST", "/v1/actions", "reader", 20),
        "insufficient_scope",
        "reader 提交动作",
    );
    expect_deny(
        policy.check("GET", "/v1/actions", "operator", 20),
        "method_not_allowed",
        "operator 使用 GET",
    );
    expect_deny(
        policy.check("POST", "/v1/reports", "admin", 20),
        "method_not_allowed",
        "admin 调用其他路径",
    );
    expect_allow(
        policy.check("POST", "/v1/actions", "operator", 20),
        "三次拒绝后的合法动作",
    );
}

#[test]
fn body_limit_is_enforced() {
    let policy = PolicySidecar::new(1);
    expect_deny(
        policy.check("POST", "/v1/actions", "operator", 1025),
        "body_too_large",
        "1025 字节的正文",
    );
    expect_allow(
        policy.check("POST", "/v1/actions", "operator", 1024),
        "恰好 1024 字节的正文",
    );
}

#[test]
fn rate_limit_has_reason() {
    let policy = PolicySidecar::new(1);
    let shared = policy.clone();
    expect_allow(
        policy.check("POST", "/v1/actions", "operator", 20),
        "窗口内第一次",
    );
    expect_deny(
        shared.check("POST", "/v1/actions", "operator", 20),
        "rate_limited",
        "共享计数的第二次",
    );
    policy.reset();
    expect_allow(
        shared.check("POST", "/v1/actions", "operator", 20),
        "新窗口第一次",
    );
    expect_deny(
        PolicySidecar::new(0).check("POST", "/v1/actions", "operator", 20),
        "rate_limited",
        "预算为零时的合法动作",
    );
}

#[test]
fn concurrency_permit_is_released() {
    let (send, receive) = mpsc::channel();
    thread::spawn(move || {
        let limiter = ConcurrencyLimiter::new(1);
        let during = limiter.run(|| limiter.run(|| "第二个动作运行了"));
        let after = limiter.run(|| "第三个动作运行了");
        let _ = send.send((during, after));
    });
    let (during, after) = receive
        .recv_timeout(Duration::from_secs(2))
        .unwrap_or_else(|error| {
            panic!("并发名额判断没有完成\n期望：名额已满时立即拒绝内层动作\n实际：{error}");
        });
    match during {
        Ok(Err(decision)) => expect_deny(decision, "concurrency_limited", "名额已满时的新动作"),
        _ => panic!(
            "占用名额时的执行顺序错误\n期望：第一个动作执行，第二个动作被拒绝\n实际：{during:?}"
        ),
    }
    if after != Ok("第三个动作运行了") {
        panic!("外层动作完成后名额没有归还\n期望：第三个动作成功执行\n实际：{after:?}");
    }
}

#[test]
fn origin_allowlist_is_enforced() {
    let allowed_origins = ["https://app.example"];
    expect_allow(
        check_origin(Some("https://app.example"), &allowed_origins),
        "白名单来源",
    );
    expect_allow(check_origin(None, &allowed_origins), "缺省来源");
    expect_deny(
        check_origin(Some("https://app.example:444"), &allowed_origins),
        "origin_denied",
        "端口不同的来源",
    );
}

#[test]
fn webhook_signature_is_checked() {
    let body = b" { \"event\" : \"ping\" }\n";
    let signature = "测试夹具";
    expect_allow(
        check_webhook(signature, body, |header, raw| {
            header == signature && raw == body
        }),
        "验签器收到原始字段并通过时",
    );
    expect_deny(
        check_webhook(signature, body, |_, _| false),
        "signature_invalid",
        "同一输入被验签器拒绝时",
    );
}

#[test]
fn trace_context_keeps_ids() {
    let actual = trace_context("req-incoming-32", "run-queued-17");
    if actual != "requestId=req-incoming-32;runId=run-queued-17" {
        panic!("动作日志无法关联该请求和运行\n期望：两个 ID 都按约定输出\n实际：{actual:?}");
    }
}
