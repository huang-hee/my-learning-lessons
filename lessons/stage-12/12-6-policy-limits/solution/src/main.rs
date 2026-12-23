use std::{sync::Arc, time::Duration};

use lesson_12_6_policy_limits::{
    ConcurrencyLimiter, PolicySidecar, check_origin, check_webhook, trace_context,
};
use tokio::{runtime::Builder, task, time::sleep};

fn main() {
    let runtime = Builder::new_current_thread()
        .enable_time()
        .build()
        .expect("创建异步运行时");
    runtime.block_on(acts());
}

async fn acts() {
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

    let slots = Arc::new(ConcurrencyLimiter::new(1));
    let busy = task::spawn({
        let slots = slots.clone();
        async move {
            slots
                .run(|| async {
                    // 模拟等待上游响应
                    sleep(Duration::from_millis(50)).await;
                    "第一个动作完成"
                })
                .await
        }
    });
    // 让出一次执行权，第一个动作先跑到等待上游的地方
    task::yield_now().await;
    println!(
        "第一个动作还在等上游: {:?}",
        slots.run(|| async { "第二个动作执行了" }).await
    );
    println!("等第一个动作结束: {:?}", busy.await.expect("第一个动作"));
    println!(
        "名额已归还: {:?}",
        slots.run(|| async { "第三个动作执行了" }).await
    );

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
