use std::thread;
use std::time::{Duration, Instant};
use tokio::runtime::{Builder, Runtime};

#[derive(Clone, Copy)]
enum Work {
    InTask,
    SpawnBlocking,
}

fn main() {
    let single = || Builder::new_current_thread().enable_time().build();
    let double = || {
        Builder::new_multi_thread()
            .worker_threads(2)
            .enable_time()
            .build()
    };
    let show = |label: &str, runtime: std::io::Result<Runtime>, work: &[Work]| {
        let beats = beats(runtime.expect("创建运行时"), work);
        println!("{label}：{beats:?}");
    };
    show("单线程，没有阻塞", single(), &[]);
    show("单线程，任务里阻塞", single(), &[Work::InTask]);
    show("单线程，spawn_blocking", single(), &[Work::SpawnBlocking]);
    show("两线程，1 件阻塞", double(), &[Work::InTask]);
    show("两线程，2 件阻塞", double(), &[Work::InTask; 2]);
}

fn read_slow_file() {
    thread::sleep(Duration::from_millis(300));
}

/// 每 50 毫秒跳一次，返回三次心跳实际发生的时刻。
fn beats(runtime: Runtime, work: &[Work]) -> Vec<u128> {
    runtime.block_on(async {
        let started = Instant::now();
        let heartbeat = tokio::spawn(async move {
            let mut times = Vec::new();
            for _ in 0..3 {
                tokio::time::sleep(Duration::from_millis(50)).await;
                times.push(started.elapsed().as_millis() / 10 * 10);
            }
            times
        });
        for kind in work {
            match kind {
                Work::InTask => tokio::spawn(async { read_slow_file() }),
                Work::SpawnBlocking => tokio::task::spawn_blocking(read_slow_file),
            };
        }
        heartbeat.await.expect("心跳任务没有 panic")
    })
}
