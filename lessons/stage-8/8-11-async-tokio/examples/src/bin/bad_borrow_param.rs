use tokio::task::JoinHandle;

fn start(url: &str) -> JoinHandle<()> {
    tokio::spawn(async move { println!("抓取 {url}") })
}

#[tokio::main]
async fn main() {
    start("/travel/expense-policy/v2")
        .await
        .expect("任务没有 panic");
}
