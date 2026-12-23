use std::rc::Rc;
use std::sync::{Arc, Mutex};
use tokio::task::JoinHandle;

async fn report(who: &str, total: u32) {
    tokio::task::yield_now().await;
    println!("{who}：合计 {total}");
}

fn start(url: &str) -> JoinHandle<()> {
    let url = url.to_owned();
    tokio::spawn(async move { report(&url, 500).await })
}

#[tokio::main]
async fn main() {
    start("借用参数，先复制一份").await.expect("任务没有 panic");

    let name = Arc::new(String::from("几处都要用，克隆 Arc"));
    let for_task = Arc::clone(&name);
    let task = tokio::spawn(async move { report(&for_task, 500).await });
    task.await.expect("任务没有 panic");

    let task = tokio::spawn(async {
        let total = {
            let limits = Rc::new([500, 650]);
            limits.iter().sum()
        };
        report("Rc 在 await 之前就释放", total).await;
    });
    task.await.expect("任务没有 panic");

    let total = Arc::new(Mutex::new(0));
    let task = tokio::spawn(async move {
        let now = {
            let mut guard = total.lock().unwrap();
            *guard += 650;
            *guard
        };
        report("守卫在 await 之前就释放", now).await;
    });
    task.await.expect("任务没有 panic");
}
