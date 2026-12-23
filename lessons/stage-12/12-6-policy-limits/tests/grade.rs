use std::{
    cell::Cell,
    future::poll_fn,
    pin::{Pin, pin},
    sync::Barrier,
    task::{Context, Poll, Waker},
    thread,
};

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

// #region 并发计数用例
#[test]
fn rate_limit_is_atomic() {
    const WORKERS: usize = 8;
    const BUDGET: usize = 2_000;

    for round in 1..=200 {
        let policy = PolicySidecar::new(BUDGET);
        let start = Barrier::new(WORKERS);
        let allowed: usize = thread::scope(|scope| {
            let workers: Vec<_> = (0..WORKERS)
                .map(|_| {
                    let policy = policy.clone();
                    let start = &start;
                    scope.spawn(move || {
                        start.wait();
                        (0..BUDGET)
                            .filter(|_| {
                                policy.check("POST", "/v1/actions", "operator", 20)
                                    == Decision::Allow
                            })
                            .count()
                    })
                })
                .collect();
            workers
                .into_iter()
                .map(|worker| worker.join().expect("提交请求的线程"))
                .sum()
        });
        if allowed != BUDGET {
            panic!(
                "第 {round} 轮，{WORKERS} 个线程同时提交，每个提交 {BUDGET} 次，放行总数和预算对不上\n期望：放行 {BUDGET} 次\n实际：放行 {allowed} 次"
            );
        }
    }
}
// #endregion 并发计数用例

/// 推进一次异步动作，不启动运行时，也不等真实时间。
fn poll_once<F: Future>(future: Pin<&mut F>) -> Poll<F::Output> {
    future.poll(&mut Context::from_waker(Waker::noop()))
}

/// 模拟等待上游的动作，`replied` 变成 true 之前一直没有结果。
async fn wait_for(replied: &Cell<bool>) -> &'static str {
    poll_fn(|_| {
        if replied.get() {
            Poll::Ready(())
        } else {
            Poll::Pending
        }
    })
    .await;
    "动作完成"
}

fn expect_run(actual: Poll<Result<&'static str, Decision>>, scene: &str) {
    if actual != Poll::Ready(Ok("动作完成")) {
        panic!("{scene}\n期望：动作执行并返回自己的结果\n实际：{actual:?}");
    }
}

fn expect_waiting(actual: Poll<Result<&'static str, Decision>>, scene: &str) {
    if actual != Poll::Pending {
        panic!("{scene}\n期望：动作开始执行，停在等待上游的地方\n实际：{actual:?}");
    }
}

// #region 异步名额用例
#[test]
fn concurrency_permit_covers_await() {
    let limiter = ConcurrencyLimiter::new(2);
    let (first_reply, second_reply) = (Cell::new(false), Cell::new(false));
    let mut first = pin!(limiter.run(|| wait_for(&first_reply)));
    let mut second = pin!(limiter.run(|| wait_for(&second_reply)));
    expect_waiting(poll_once(first.as_mut()), "共 2 个名额，第一个动作");
    expect_waiting(poll_once(second.as_mut()), "共 2 个名额，第二个动作");

    let started = Cell::new(false);
    let third = poll_once(pin!(limiter.run(|| async {
        started.set(true);
        "第三个动作执行了"
    })));
    match third {
        Poll::Ready(Err(decision)) => {
            expect_deny(decision, "concurrency_limited", "名额用完时的第三个动作");
        }
        other => panic!(
            "前两个动作还在等上游，名额却已经空出来了\n期望：第三个动作立即得到 concurrency_limited\n实际：{other:?}"
        ),
    }
    if started.get() {
        panic!("第三个动作被拒绝了，它的代码却执行过\n期望：没有名额就不执行\n实际：已经执行");
    }

    first_reply.set(true);
    expect_run(poll_once(first.as_mut()), "上游回复后，第一个动作");
    expect_run(
        poll_once(pin!(limiter.run(|| async { "动作完成" }))),
        "第一个动作结束、第二个还在等，此时空出一个名额",
    );
}
// #endregion 异步名额用例

#[test]
fn concurrency_permit_is_released() {
    let limiter = ConcurrencyLimiter::new(1);
    let next = |scene: &str| {
        expect_run(poll_once(pin!(limiter.run(|| async { "动作完成" }))), scene);
    };
    next("名额空闲时的动作");
    next("上一个动作正常完成后，名额应已归还");

    let failed = poll_once(pin!(limiter.run(|| async { Err::<(), _>("上游断开连接") })));
    if failed != Poll::Ready(Ok(Err("上游断开连接"))) {
        panic!("动作自己的错误没有原样返回\n期望：Ok(Err(\"上游断开连接\"))\n实际：{failed:?}");
    }
    next("上一个动作返回错误后，名额应已归还");

    {
        let never = Cell::new(false);
        let mut cancelled = pin!(limiter.run(|| wait_for(&never)));
        expect_waiting(poll_once(cancelled.as_mut()), "随后会被取消的动作");
        // 离开这个代码块时动作被丢弃，相当于客户端断开、请求被取消
    }
    next("上一个动作等到一半被取消后，名额应已归还");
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
