#[tokio::main]
async fn main() {
    let url = String::from("/travel/expense-policy/v2");
    let borrowed = &url;
    let task = tokio::spawn(async move { println!("抓取 {borrowed}") });
    task.await.expect("任务没有 panic");
}
