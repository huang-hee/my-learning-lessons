use std::sync::mpsc;
use std::thread;
use std::time::Duration;
use tokio::time::sleep;

#[tokio::main(flavor = "current_thread")]
async fn main() {
    let task = tokio::spawn(async {
        sleep(Duration::from_millis(50)).await;
        println!("异步任务做完了");
    });
    tokio::task::yield_now().await;
    task.abort();
    println!("异步任务：{}", describe(task.await));

    let (started, wait) = mpsc::channel();
    let task = tokio::task::spawn_blocking(move || {
        started.send(()).expect("通知主任务");
        thread::sleep(Duration::from_millis(50));
        println!("阻塞的闭包做完了");
    });
    wait.recv().expect("等闭包开始");
    task.abort();
    println!("阻塞任务：{}", describe(task.await));
}

fn describe(result: Result<(), tokio::task::JoinError>) -> &'static str {
    match result {
        Ok(()) => "正常结束，abort 没有起作用",
        Err(error) if error.is_cancelled() => "被取消",
        Err(_) => "panic 了",
    }
}
