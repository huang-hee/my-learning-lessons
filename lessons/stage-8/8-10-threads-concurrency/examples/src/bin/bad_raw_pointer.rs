use std::thread;

/// C 库给的句柄，只是一个地址。
struct Handle(*mut u32);

fn main() {
    let handle = Handle(std::ptr::null_mut());
    let worker = thread::spawn(move || drop(handle));
    worker.join().expect("没有 panic");
}
