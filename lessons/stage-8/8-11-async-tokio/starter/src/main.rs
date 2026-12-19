mod fixture;

use policy_fetcher::fetch_policy;
use reqwest::Client;
use std::time::Duration;
use tokio::{net::TcpListener, time::timeout};

#[tokio::main(flavor = "current_thread")]
async fn main() {
    let listener = TcpListener::bind("127.0.0.1:0").await.expect("监听本机");
    let base = format!("http://{}", listener.local_addr().expect("获取本地地址"));
    let client = Client::builder().no_proxy().build().expect("创建客户端");

    timeout(Duration::from_secs(10), async {
        single(&listener, &base, &client).await;
    })
    .await
    .expect("本机演示未完成，请检查任务是否在等待对方先继续");
}

async fn single(listener: &TcpListener, base: &str, client: &Client) {
    println!("第 1 幕 · 创建 Future，随后才开始驱动");
    let url = format!("{base}/travel/expense-policy/v1");
    let request = fetch_policy(client, &url);
    println!("已拿到 Future；开始等待请求结果");

    let (result, ()) = tokio::join!(request, async {
        let (socket, path) = fixture::receive(listener).await;
        println!("服务端收到 {path}");
        fixture::respond(socket, &path).await;
    });
    println!("抓取结果 {result:?}");
}
