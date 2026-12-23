use std::{
    sync::{Mutex, RwLock},
    thread,
    time::{Duration, Instant},
};

const READ: Duration = Duration::from_millis(50);

fn four_readers(read: impl Fn() + Sync) -> u128 {
    let start = Instant::now();
    thread::scope(|scope| {
        for _ in 0..4 {
            scope.spawn(&read);
        }
    });
    start.elapsed().as_millis() / 50 * 50
}

fn main() {
    let mutex = Mutex::new(500);
    let rwlock = RwLock::new(500);
    let one_by_one = four_readers(|| {
        let _limit = mutex.lock().expect("没有 panic");
        thread::sleep(READ);
    });
    let together = four_readers(|| {
        let _limit = rwlock.read().expect("没有 panic");
        thread::sleep(READ);
    });
    println!("Mutex 约 {one_by_one} 毫秒，RwLock 约 {together} 毫秒");
}
