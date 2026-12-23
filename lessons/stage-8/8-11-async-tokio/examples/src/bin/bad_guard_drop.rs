use std::sync::{Arc, Mutex};

async fn report(total: u32) {
    tokio::task::yield_now().await;
    println!("合计 {total}");
}

#[tokio::main]
async fn main() {
    let total = Arc::new(Mutex::new(0));
    let task = tokio::spawn(async move {
        let mut guard = total.lock().unwrap();
        *guard += 650;
        let now = *guard;
        drop(guard);
        report(now).await;
    });
    task.await.expect("任务没有 panic");
}
