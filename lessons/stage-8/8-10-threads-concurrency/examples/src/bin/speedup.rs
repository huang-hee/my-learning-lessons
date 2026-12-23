use std::{
    hint::black_box,
    sync::Mutex,
    thread,
    time::{Duration, Instant},
};

fn work(rounds: u64) -> u64 {
    (0..rounds).fold(7, |state, n| black_box(state * 31 % 1_000_003 + n))
}

fn timed(threads: u64, job: impl Fn(u64) + Sync) -> Duration {
    let start = Instant::now();
    thread::scope(|scope| {
        for _ in 0..threads {
            scope.spawn(|| job(threads));
        }
    });
    start.elapsed()
}

fn main() {
    println!("可用的并行数 {:?}", thread::available_parallelism());
    const BIG: u64 = 400_000_000;
    let base = timed(1, |_| {
        black_box(work(BIG));
    });
    for threads in [1, 2, 4, 8] {
        let time = timed(threads, |threads| {
            black_box(work(BIG / threads));
        });
        let times = base.as_secs_f64() / time.as_secs_f64();
        println!(
            "大任务 {threads} 条线程 {:>5} 毫秒，{times:.1} 倍",
            time.as_millis()
        );
    }

    let start = Instant::now();
    black_box(work(100));
    println!("小任务直接算 {:?}", start.elapsed());
    let small = timed(4, |_| {
        black_box(work(25));
    });
    println!("小任务分给 4 条线程 {small:?}");

    const ADDS: u64 = 2_000_000;
    for threads in [1, 4] {
        let total = Mutex::new(0u64);
        let shared = timed(threads, |threads| {
            for n in 0..ADDS / threads {
                *total.lock().expect("没有 panic") += n;
            }
        });
        println!(
            "每加一次都拿锁，{threads} 条线程 {} 毫秒",
            shared.as_millis()
        );
    }
}
