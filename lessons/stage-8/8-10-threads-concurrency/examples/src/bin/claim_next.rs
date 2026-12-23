use std::{
    sync::atomic::{AtomicUsize, Ordering},
    thread,
    time::{Duration, Instant},
};

const COSTS: [u64; 6] = [60, 10, 60, 10, 60, 10];

fn check(index: usize) {
    thread::sleep(Duration::from_millis(COSTS[index]));
}

fn main() {
    let start = Instant::now();
    thread::scope(|scope| {
        for worker in 0..2 {
            scope.spawn(move || (worker..COSTS.len()).step_by(2).for_each(check));
        }
    });
    println!("固定分工约 {} 毫秒", start.elapsed().as_millis() / 10 * 10);

    let start = Instant::now();
    let next = AtomicUsize::new(0);
    thread::scope(|scope| {
        for _ in 0..2 {
            scope.spawn(|| {
                loop {
                    let index = next.fetch_add(1, Ordering::Relaxed);
                    if index >= COSTS.len() {
                        break;
                    }
                    check(index);
                }
            });
        }
    });
    println!("做完再领约 {} 毫秒", start.elapsed().as_millis() / 10 * 10);
}
