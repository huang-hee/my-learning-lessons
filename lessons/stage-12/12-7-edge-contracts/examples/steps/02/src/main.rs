use std::time::Duration;

use lesson_12_7_edge_contracts::{
    EdgeConfig, PolicyResponse, handle_policy_result, parse_audit, retry_after,
};

fn main() {
    println!("第 1 幕　策略结果");
    let strict = EdgeConfig {
        fail_open: false,
        timeout: Duration::from_millis(100),
    };
    let degradable = EdgeConfig {
        fail_open: true,
        ..strict
    };
    let fast = Duration::from_millis(20);
    println!(
        "按时允许 {:?}",
        handle_policy_result(&strict, PolicyResponse::Allowed(fast))
    );
    println!(
        "按时拒绝 {:?}",
        handle_policy_result(&degradable, PolicyResponse::Denied(fast))
    );
    println!(
        "写入时不可用 {:?}",
        handle_policy_result(&strict, PolicyResponse::Unavailable)
    );
    println!(
        "只读时拒绝来晚了 {:?}",
        handle_policy_result(&degradable, PolicyResponse::Denied(strict.timeout * 3))
    );
    println!(
        "只读时允许来晚了 {:?}",
        handle_policy_result(&degradable, PolicyResponse::Allowed(strict.timeout))
    );

    println!("第 2 幕　退避间隔");
    for attempt in [0, 2, 5, 6] {
        println!(
            "第 {attempt} 次等待 {} ms",
            retry_after(attempt).as_millis()
        );
    }

    println!("第 3 幕　审计上下文");
    let metadata = [
        ("x-request-id", "req-42"),
        ("x-tenant-id", "ops"),
        ("x-subject-id", "operator-7"),
    ];
    println!("元数据完整 {:?}", parse_audit(&metadata));
    println!("缺少主体 {:?}", parse_audit(&metadata[..2]));
}
