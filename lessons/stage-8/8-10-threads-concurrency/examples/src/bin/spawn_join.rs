use std::thread;

fn main() {
    let claims = vec![480, 540, 610];
    let worker = thread::spawn(move || {
        let over = claims.iter().filter(|amount| **amount > 500).count();
        (claims.len(), over)
    });
    println!("主线程继续往下走");
    let (total, over) = worker.join().expect("没有 panic");
    println!("{total} 条里 {over} 条超额");
}
