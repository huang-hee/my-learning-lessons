use std::{
    sync::atomic::{AtomicBool, AtomicU32, Ordering},
    thread,
};

fn main() {
    let limit = AtomicU32::new(0);
    let ready = AtomicBool::new(false);
    thread::scope(|scope| {
        scope.spawn(|| {
            limit.store(650, Ordering::Relaxed);
            ready.store(true, Ordering::Release);
        });
        scope.spawn(|| {
            while !ready.load(Ordering::Acquire) {
                thread::yield_now();
            }
            println!("限额 {}", limit.load(Ordering::Relaxed));
        });
    });
}
