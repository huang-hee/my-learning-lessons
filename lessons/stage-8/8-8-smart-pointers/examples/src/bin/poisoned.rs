use std::sync::{Mutex, PoisonError};
use std::thread;

struct Stats {
    count: u32,
    total: u32,
}

fn main() {
    let rates = Mutex::new(vec![500]);
    let stats = Mutex::new(Stats {
        count: 1,
        total: 500,
    });
    thread::scope(|scope| {
        let loading = scope.spawn(|| {
            let mut rates = rates.lock().unwrap();
            let rate = "六百五".parse().expect("制度文件应当写数字");
            rates.push(rate);
        });
        let counting = scope.spawn(|| {
            let mut stats = stats.lock().unwrap();
            stats.count += 1;
            stats.total += "六百五".parse::<u32>().expect("制度文件应当写数字");
        });
        let _ = (loading.join(), counting.join());
    });

    println!("额度表中毒了吗：{}", rates.is_poisoned());
    let rates = rates.lock().unwrap_or_else(PoisonError::into_inner);
    println!("取回额度表：{rates:?}");
    let stats = stats.lock().unwrap_or_else(PoisonError::into_inner);
    println!("取回统计：{} 条，共 {} 元", stats.count, stats.total);
}
