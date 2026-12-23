use std::{cell::RefCell, thread};

fn main() {
    let limit = RefCell::new(500);
    thread::scope(|scope| {
        scope.spawn(|| println!("{}", limit.borrow()));
    });
}
