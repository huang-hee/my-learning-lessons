use std::sync::{Arc, Mutex};

async fn report(who: &str) {
    tokio::task::yield_now().await;
    println!("{who} 保存完毕");
}

#[tokio::main]
async fn main() {
    let saving = Arc::new(Mutex::new(()));
    let task = tokio::spawn(async move {
        let guard = saving.lock().unwrap();
        println!("占住 saving");
        drop(guard);
        report("差旅库").await;
    });
    task.await.expect("任务没有 panic");
}
