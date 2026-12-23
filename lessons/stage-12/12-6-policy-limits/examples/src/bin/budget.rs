use std::{
    sync::{
        Barrier,
        atomic::{AtomicUsize, Ordering::Relaxed},
    },
    thread,
};

const BUDGET: usize = 50_000;
const WORKERS: usize = 8;

/// 8 个线程同时开始，各提交 50000 次，返回放行总数。
fn total_allowed(check: impl Fn() -> bool + Sync) -> usize {
    let start = Barrier::new(WORKERS);
    thread::scope(|scope| {
        let workers: Vec<_> = (0..WORKERS)
            .map(|_| {
                scope.spawn(|| {
                    start.wait();
                    (0..BUDGET).filter(|_| check()).count()
                })
            })
            .collect();
        workers
            .into_iter()
            .map(|worker| worker.join().expect("提交请求的线程"))
            .sum()
    })
}

fn main() {
    let used = AtomicUsize::new(0);
    let atomic = total_allowed(|| {
        used.fetch_update(Relaxed, Relaxed, |used| (used < BUDGET).then(|| used + 1))
            .is_ok()
    });
    println!("fetch_update             放行 {atomic} 次");

    let used = AtomicUsize::new(0);
    let overwritten = total_allowed(|| {
        let seen = used.load(Relaxed);
        if seen < BUDGET {
            used.store(seen + 1, Relaxed);
        }
        seen < BUDGET
    });
    println!("先 load，再 store        放行 {overwritten} 次");

    let used = AtomicUsize::new(0);
    let late = total_allowed(|| {
        let allowed = used.load(Relaxed) < BUDGET;
        if allowed {
            used.fetch_add(1, Relaxed);
        }
        allowed
    });
    println!("先 load，再 fetch_add    放行 {late} 次");
}
