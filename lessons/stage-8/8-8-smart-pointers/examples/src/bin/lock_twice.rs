use std::sync::{Mutex, mpsc};
use std::thread;
use std::time::Duration;

fn rate_or_default(cached: &Mutex<Option<u32>>) -> u32 {
    match *cached.lock().unwrap() {
        Some(rate) => rate,
        None => {
            println!("没有缓存，写入默认额度");
            *cached.lock().unwrap() = Some(500);
            500
        }
    }
}

fn main() {
    let (done, finished) = mpsc::channel();
    thread::spawn(move || {
        let cached = Mutex::new(None);
        let _ = done.send(rate_or_default(&cached));
    });

    match finished.recv_timeout(Duration::from_secs(1)) {
        Ok(rate) => println!("每晚 {rate} 元"),
        Err(error) => println!("等了 1 秒：{error}"),
    }
}
