use std::{
    sync::{Condvar, Mutex},
    thread,
};

fn main() {
    let limit = Mutex::new(None);
    let changed = Condvar::new();
    thread::scope(|scope| {
        scope.spawn(|| {
            let guard = limit.lock().expect("没有 panic");
            let guard = changed
                .wait_while(guard, |value: &mut Option<u32>| value.is_none())
                .expect("没有 panic");
            println!("等到了限额 {guard:?}");
        });
        scope.spawn(|| {
            *limit.lock().expect("没有 panic") = Some(650);
            changed.notify_all();
        });
    });
}
