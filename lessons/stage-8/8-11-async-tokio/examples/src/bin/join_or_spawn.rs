use std::time::{Duration, Instant};

async fn wait_for(name: &str) -> usize {
    tokio::time::sleep(Duration::from_millis(100)).await;
    name.len()
}

/// 占住当前线程 100 毫秒，代替一段计算。
async fn compute() {
    let started = Instant::now();
    while started.elapsed() < Duration::from_millis(100) {}
}

#[tokio::main(worker_threads = 2)]
async fn main() {
    let library = String::from("travel");

    let started = Instant::now();
    let (a, b) = tokio::join!(wait_for(&library), wait_for(&library));
    println!("join! 同时等两份：{} 毫秒，{a} {b}", tens(started));

    let started = Instant::now();
    let first = tokio::spawn(async { tokio::join!(compute(), compute()) });
    first.await.expect("任务没有 panic");
    println!("join! 做两份计算：{} 毫秒", tens(started));

    let started = Instant::now();
    let (first, second) = (tokio::spawn(compute()), tokio::spawn(compute()));
    first.await.expect("任务没有 panic");
    second.await.expect("任务没有 panic");
    println!("spawn 两份计算：{} 毫秒", tens(started));
}

fn tens(started: Instant) -> u128 {
    started.elapsed().as_millis() / 10 * 10
}
