use std::{
    sync::{Arc, Barrier, Mutex, mpsc},
    thread,
    time::Duration,
};

fn main() {
    // 加上参数 barrier，就把死锁示例里的 Barrier 留着。
    let keep_barrier = std::env::args().nth(1).as_deref() == Some("barrier");
    let travel = Arc::new(Mutex::new(1000));
    let finance = Arc::new(Mutex::new(1000));
    let both_hold_one = Arc::new(Barrier::new(2));
    let (done, finished) = mpsc::channel();

    // 一条转 100 到财务，一条转 300 回差旅
    for to_finance in [100, -300] {
        let (travel, finance) = (Arc::clone(&travel), Arc::clone(&finance));
        let (both_hold_one, done) = (Arc::clone(&both_hold_one), done.clone());
        thread::spawn(move || {
            let mut travel = travel.lock().expect("没有 panic");
            if keep_barrier {
                both_hold_one.wait();
            }
            let mut finance = finance.lock().expect("没有 panic");
            *travel -= to_finance;
            *finance += to_finance;
            let _ = done.send((*travel, *finance));
        });
    }

    for count in 1..=2 {
        match finished.recv_timeout(Duration::from_secs(1)) {
            Ok(_) if count == 1 => println!("完成 1 笔"),
            Ok((travel, finance)) => println!("完成 2 笔：差旅 {travel}，财务 {finance}"),
            Err(error) => return println!("等了 1 秒：{error}"),
        }
    }
}
