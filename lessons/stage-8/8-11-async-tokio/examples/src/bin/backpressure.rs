use std::time::Duration;
use tokio::sync::mpsc;
use tokio::time::timeout;

#[tokio::main(flavor = "current_thread")]
async fn main() {
    let (sender, mut receiver) = mpsc::channel(2);
    for page in 1..=3 {
        match timeout(Duration::from_millis(50), sender.send(page)).await {
            Ok(result) => println!("第 {page} 页放进队列：{result:?}"),
            Err(_) => println!("第 {page} 页等了 50 毫秒，队列一直是满的"),
        }
    }
    println!("取走 {:?}", receiver.recv().await);
    println!("再发第 3 页：{:?}", sender.send(3).await);

    let (sender, receiver) = mpsc::unbounded_channel();
    for page in 1..=10_000 {
        sender.send(page).expect("接收端还在");
    }
    println!("无界通道一次也没等，堆了 {} 页", receiver.len());
}
