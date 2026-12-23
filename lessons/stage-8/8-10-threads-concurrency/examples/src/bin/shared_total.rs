use std::{
    sync::{Arc, Mutex},
    thread,
};

fn main() {
    let total = Arc::new(Mutex::new(0));
    let workers: Vec<_> = (0..4)
        .map(|_| {
            let total = Arc::clone(&total);
            thread::spawn(move || {
                for _ in 0..10_000 {
                    *total.lock().expect("持锁时不会 panic") += 1;
                }
            })
        })
        .collect();
    for worker in workers {
        worker.join().expect("没有 panic");
    }
    println!("{}", *total.lock().expect("持锁时不会 panic"));
}
