use std::{sync::Mutex, thread};

fn main() {
    let ledger = Mutex::new(vec![480]);
    thread::scope(|scope| {
        let worker = scope.spawn(|| {
            let mut rows = ledger.lock().expect("第一次拿锁");
            rows.push(540);
            panic!("写到一半出错");
        });
        println!("工作线程 panic 了：{}", worker.join().is_err());
    });

    match ledger.lock() {
        Ok(rows) => println!("正常：{rows:?}"),
        Err(poisoned) => println!("锁中毒，里面是 {:?}", poisoned.into_inner()),
    }
}
