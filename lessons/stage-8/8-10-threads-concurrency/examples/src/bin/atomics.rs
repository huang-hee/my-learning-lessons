use std::{
    sync::atomic::{AtomicU32, Ordering},
    thread,
};

fn four_threads(step: impl Fn() + Sync) {
    thread::scope(|scope| {
        for _ in 0..4 {
            scope.spawn(|| (0..10_000).for_each(|_| step()));
        }
    });
}

fn main() {
    let split = AtomicU32::new(0);
    four_threads(|| split.store(split.load(Ordering::Relaxed) + 1, Ordering::Relaxed));
    println!("先读再写：{}", split.into_inner());

    let whole = AtomicU32::new(0);
    four_threads(|| {
        whole.fetch_add(1, Ordering::Relaxed);
    });
    println!("fetch_add：{}", whole.into_inner());
}
