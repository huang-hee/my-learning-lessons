use std::time::Duration;
use tokio::time::{sleep, timeout};

struct Connection(&'static str);

impl Drop for Connection {
    fn drop(&mut self) {
        println!("  {} 的连接已关闭", self.0);
    }
}

async fn fetch(name: &'static str, cost: Duration) -> &'static str {
    let _connection = Connection(name);
    println!("  {name}：开始等响应");
    sleep(cost).await;
    println!("  {name}：收到响应");
    "每晚 650 元"
}

#[tokio::main(flavor = "current_thread")]
async fn main() {
    let limit = Duration::from_millis(200);
    let fast = timeout(limit, fetch("差旅库", Duration::from_millis(10))).await;
    println!("{fast:?}");
    let slow = timeout(limit, fetch("财务库", Duration::from_secs(60))).await;
    println!("{slow:?}");
}
