use std::{cell::Cell, thread};

thread_local! {
    static CHECKED: Cell<u32> = const { Cell::new(0) };
}

fn check_one() -> u32 {
    CHECKED.set(CHECKED.get() + 1);
    CHECKED.get()
}

fn main() {
    check_one();
    check_one();
    let other = thread::spawn(check_one).join().expect("没有 panic");
    println!("主线程 {}，另一条线程 {other}", CHECKED.get());
}
