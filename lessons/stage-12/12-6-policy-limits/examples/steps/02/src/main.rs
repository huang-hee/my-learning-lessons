use lesson_12_6_policy_limits::{
    ConcurrencyLimiter, PolicySidecar, check_origin, check_webhook, trace_context,
};

fn main() {
    println!("第 1 幕 | 敏感动作");
    let policy = PolicySidecar::new(1);
    println!(
        "reader: {:?}",
        policy.check("POST", "/v1/actions", "reader", 20)
    );
    println!(
        "operator: {:?}",
        policy.check("POST", "/v1/actions", "operator", 20)
    );

    println!("第 2 幕 | 速率限制与并发限制");
    println!(
        "同一窗口再次提交: {:?}",
        policy.check("POST", "/v1/actions", "operator", 20)
    );
    policy.reset();
    println!(
        "新窗口首次提交: {:?}",
        policy.check("POST", "/v1/actions", "operator", 20)
    );

    let slots = ConcurrencyLimiter::new(1);
    let while_busy = slots.run(|| slots.run(|| "执行动作"));
    println!("前一个动作尚未完成: {while_busy:?}");
    println!("名额已归还: {:?}", slots.run(|| "执行动作"));

    println!("第 3 幕 | 来源、验签和关联字段");
    println!(
        "来源检查: {:?}",
        check_origin(Some("https://app.example"), &["https://app.example"])
    );
    // 示例只模拟受信任验签器返回的结果。
    println!(
        "验签通过: {:?}",
        check_webhook("测试夹具", b"ping", |_, _| true)
    );
    println!(
        "验签失败: {:?}",
        check_webhook("测试夹具", b"ping", |_, _| false)
    );
    println!("{}", trace_context("req-1", "run-2"));
}
