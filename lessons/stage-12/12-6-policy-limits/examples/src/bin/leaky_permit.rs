use std::time::Duration;

use tokio::{
    runtime::Builder,
    sync::Semaphore,
    task,
    time::{Instant, sleep},
};

struct LeakyLimiter {
    permits: Semaphore,
}

impl LeakyLimiter {
    // #region 同步的 run
    /// 错误写法：run 是同步函数。
    fn run<T>(&self, operation: impl FnOnce() -> T) -> Result<T, &'static str> {
        let _permit = self.permits.try_acquire().map_err(|_| "没有空闲执行名额")?;
        Ok(operation()) // 传入 || async { … } 时，得到的是还没开始的 Future
    } // _permit 在这里被丢弃，名额归还
    // #endregion 同步的 run
}

async fn wait_upstream(name: &'static str) -> &'static str {
    sleep(Duration::from_millis(200)).await;
    name
}

async fn tour() {
    let slots = LeakyLimiter {
        permits: Semaphore::new(1),
    };
    let started = Instant::now();
    let first = slots
        .run(|| wait_upstream("第一个操作完成"))
        .expect("名额空闲");
    println!(
        "第一次 run 已经返回，空闲名额 {}",
        slots.permits.available_permits()
    );
    let second = slots
        .run(|| wait_upstream("第二个操作完成"))
        .expect("上限是 1，这里本该被拒绝");

    let (first, second) = (task::spawn(first), task::spawn(second));
    println!("{}", first.await.expect("第一个操作"));
    println!("{}", second.await.expect("第二个操作"));
    let overlapped = started.elapsed() < Duration::from_millis(400);
    println!("每个操作要等 200 毫秒，两个同时在跑: {overlapped}");
}

fn main() {
    Builder::new_current_thread()
        .enable_time()
        .build()
        .expect("创建异步运行时")
        .block_on(tour());
}
