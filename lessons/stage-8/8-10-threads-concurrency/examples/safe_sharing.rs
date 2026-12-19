use std::{
    cell::RefCell,
    sync::{Arc, Mutex},
    thread,
};

fn main() {
    let owned: RefCell<u32> = RefCell::new(500);
    let worker = thread::spawn(move || *owned.borrow());
    println!("移动所有权：{}", worker.join().expect("工作线程应正常退出"));

    let limit = Arc::new(Mutex::new(500));
    let worker_limit = Arc::clone(&limit);
    let worker = thread::spawn(move || {
        *worker_limit.lock().expect("成功取得锁") = 650;
    });
    worker.join().expect("工作线程应正常退出");
    println!("线程间共享：{}", *limit.lock().expect("成功取得锁"));
}
