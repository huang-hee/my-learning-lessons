use std::{
    sync::{Arc, Barrier, Mutex, mpsc},
    thread,
    time::Duration,
};

fn main() {
    let travel = Arc::new(Mutex::new(1000));
    let finance = Arc::new(Mutex::new(1000));
    let both_hold_one = Arc::new(Barrier::new(2));
    let (done, finished) = mpsc::channel();

    for (name, first, second) in [
        ("差旅→财务", &travel, &finance),
        ("财务→差旅", &finance, &travel),
    ] {
        let (first, second) = (Arc::clone(first), Arc::clone(second));
        let (both_hold_one, done) = (Arc::clone(&both_hold_one), done.clone());
        thread::spawn(move || {
            let mut from = first.lock().expect("没有 panic");
            both_hold_one.wait();
            println!("{name}：拿到第一把，等第二把");
            let mut to = second.lock().expect("没有 panic");
            *from -= 100;
            *to += 100;
            let _ = done.send(name);
        });
    }

    match finished.recv_timeout(Duration::from_secs(1)) {
        Ok(name) => println!("{name} 完成"),
        Err(error) => println!("等了 1 秒：{error}"),
    }
}
