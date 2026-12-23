use std::sync::{Arc, Barrier, Mutex, mpsc};
use std::thread;
use std::time::Duration;

fn main() {
    let rates = Arc::new(Mutex::new(500));
    let log = Arc::new(Mutex::new(Vec::new()));
    let both_hold_one = Arc::new(Barrier::new(2));
    let (done, finished) = mpsc::channel();

    let (rates_a, log_a) = (Arc::clone(&rates), Arc::clone(&log));
    let (hold_a, done_a) = (Arc::clone(&both_hold_one), done.clone());
    thread::spawn(move || {
        let rate = rates_a.lock().unwrap();
        hold_a.wait();
        log_a.lock().unwrap().push(*rate);
        let _ = done_a.send("先锁额度，再锁日志");
    });
    thread::spawn(move || {
        let log = log.lock().unwrap();
        both_hold_one.wait();
        println!("日志 {} 条，额度 {}", log.len(), rates.lock().unwrap());
        let _ = done.send("先锁日志，再锁额度");
    });

    match finished.recv_timeout(Duration::from_secs(1)) {
        Ok(name) => println!("{name}：完成"),
        Err(error) => println!("等了 1 秒：{error}"),
    }
}
