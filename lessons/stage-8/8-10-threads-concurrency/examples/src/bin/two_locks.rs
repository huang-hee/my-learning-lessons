use std::{sync::Mutex, thread};

fn main() {
    let total = Mutex::new(0);
    thread::scope(|scope| {
        for _ in 0..4 {
            scope.spawn(|| {
                for _ in 0..10_000 {
                    let current = *total.lock().expect("持锁时不会 panic");
                    *total.lock().expect("持锁时不会 panic") = current + 1;
                }
            });
        }
    });
    println!("{}", *total.lock().expect("持锁时不会 panic"));
}
