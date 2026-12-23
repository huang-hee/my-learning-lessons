use std::sync::{Barrier, Mutex};
use std::thread;

fn main() {
    let cached = Mutex::new(None);
    let both_missed = Barrier::new(2);
    thread::scope(|scope| {
        for _ in 0..2 {
            let cached = &cached;
            let both_missed = &both_missed;
            scope.spawn(move || {
                let hit = *cached.lock().unwrap();
                if hit.is_none() {
                    both_missed.wait();
                    println!("读取 travel v1");
                    *cached.lock().unwrap() = Some(500);
                }
            });
        }
    });
    println!("最终额度：{:?}", *cached.lock().unwrap());
}
