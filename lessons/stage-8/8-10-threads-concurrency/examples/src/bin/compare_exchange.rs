use std::{
    sync::atomic::{AtomicU32, Ordering},
    thread,
};

/// 还有余额就扣一次，返回是否扣成功。
fn take(budget: &AtomicU32, amount: u32) -> bool {
    let mut current = budget.load(Ordering::SeqCst);
    while current >= amount {
        match budget.compare_exchange(
            current,
            current - amount,
            Ordering::SeqCst,
            Ordering::SeqCst,
        ) {
            Ok(_) => return true,
            Err(changed) => current = changed,
        }
    }
    false
}

fn main() {
    let budget = AtomicU32::new(1000);
    let granted = AtomicU32::new(0);
    thread::scope(|scope| {
        for _ in 0..8 {
            scope.spawn(|| {
                if take(&budget, 300) {
                    granted.fetch_add(1, Ordering::Relaxed);
                }
            });
        }
    });
    println!("批了 {granted:?} 笔，还剩 {budget:?} 元");
}
