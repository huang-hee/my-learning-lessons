use std::{cell::Cell, thread};

struct Counter(Cell<u32>);

// 反例：Cell 不能同时借给几条线程，这个担保是假的。
unsafe impl Sync for Counter {}

impl Counter {
    fn add(&self) {
        self.0.set(self.0.get() + 1);
    }
}

fn main() {
    let counter = Counter(Cell::new(0));
    thread::scope(|scope| {
        for _ in 0..4 {
            scope.spawn(|| (0..10_000).for_each(|_| counter.add()));
        }
    });
    println!("{}", counter.0.get());
}
