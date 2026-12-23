use std::sync::Arc;
use std::sync::atomic::{AtomicUsize, Ordering::SeqCst};
use std::time::Duration;
use tokio::sync::Semaphore;
use tokio::task::JoinSet;

#[tokio::main]
async fn main() {
    for limit in [100, 4] {
        println!("{limit} 个名额，同时进行最多 {} 件", peak(limit).await);
    }
}

async fn peak(limit: usize) -> usize {
    let slots = Arc::new(Semaphore::new(limit));
    let running = Arc::new(AtomicUsize::new(0));
    let mut tasks = JoinSet::new();
    for _ in 0..100 {
        let (slots, running) = (slots.clone(), running.clone());
        tasks.spawn(async move {
            let _slot = slots.acquire_owned().await.expect("信号量没有关闭");
            let now = running.fetch_add(1, SeqCst) + 1;
            tokio::time::sleep(Duration::from_millis(20)).await;
            running.fetch_sub(1, SeqCst);
            now
        });
    }
    tasks.join_all().await.into_iter().max().unwrap_or(0)
}
