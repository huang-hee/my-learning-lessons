use std::cell::RefCell;
use std::sync::Arc;
use std::thread;

fn main() {
    let shared = Arc::new(RefCell::new(500));
    let worker = thread::spawn(move || *shared.borrow_mut() = 650);
    worker.join().unwrap();
}
