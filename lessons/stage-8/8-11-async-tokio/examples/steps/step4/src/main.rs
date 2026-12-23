mod fixture;

use policy_fetcher::{fetch_all, fetch_policy};
use reqwest::Client;
use std::num::NonZeroUsize;
use std::time::Duration;
use tokio::{io::AsyncReadExt, net::TcpListener, sync::oneshot, time::timeout};

#[tokio::main(flavor = "current_thread")]
async fn main() {
    let listener = TcpListener::bind("127.0.0.1:0").await.expect("监听本机");
    let base = format!("http://{}", listener.local_addr().expect("获取本地地址"));
    let client = Client::builder().no_proxy().build().expect("创建客户端");

    timeout(Duration::from_secs(10), async {
        single(&listener, &base, &client).await;
        batch(&listener, &base, &client).await;
        stop_batch(&listener, &base, &client).await;
        limited_batch(&listener, &base, &client).await;
    })
    .await
    .expect("本机演示未完成，请检查任务是否在等待对方先继续");
}

fn at_most(count: usize) -> NonZeroUsize {
    NonZeroUsize::new(count).expect("上限至少是 1")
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

async fn batch(listener: &TcpListener, base: &str, client: &Client) {
    println!("第 2 幕 · 等两份请求都到达，服务端才回复");
    let urls = ["/travel/expense-policy/v2", "/finance/expense-policy/v1"]
        .map(|path| format!("{base}{path}"))
        .to_vec();
    let (_keep_open, stop) = oneshot::channel();
    let serving = async {
        let first = fixture::receive(listener).await;
        let second = fixture::receive(listener).await;
        println!("服务端收齐 2 份请求，开始回复");
        for (socket, path) in [first, second] {
            fixture::respond(socket, &path).await;
        }
    };
    let (results, ()) = tokio::join!(fetch_all(client.clone(), urls, at_most(8), stop), serving);
    let mut results = results.expect("批次正常完成");
    results.sort_by(|a, b| a.url.cmp(&b.url));
    for item in results {
        println!("{} → {:?}", item.url.trim_start_matches(base), item.result);
    }
}

async fn stop_batch(listener: &TcpListener, base: &str, client: &Client) {
    println!("第 3 幕 · 收到请求后发出停止信号");
    let urls = vec![format!("{base}/travel/expense-policy/v2")];
    let (send_stop, stop) = oneshot::channel();
    let serving = async {
        let (mut socket, _) = fixture::receive(listener).await;
        println!("服务端已收到请求，暂不回复");
        send_stop.send(()).expect("发送停止信号");
        let mut buffer = [0];
        let bytes = socket.read(&mut buffer).await.expect("等待客户端关闭");
        assert_eq!(bytes, 0, "取消后应关闭此 HTTP 连接");
    };
    let (result, ()) = tokio::join!(fetch_all(client.clone(), urls, at_most(8), stop), serving);
    println!("批次结果 {result:?}");
    println!("服务端观察到客户端断开");
}

async fn limited_batch(listener: &TcpListener, base: &str, client: &Client) {
    println!("第 4 幕 · 6 个地址，最多同时抓 2 个");
    let urls = vec![format!("{base}/travel/expense-policy/v2"); 6];
    let (_keep_open, stop) = oneshot::channel();
    let serving = async {
        let (mut held, mut most, mut served) = (Vec::new(), 0, 0);
        while served < 6 {
            // 先等一会儿，再也没有新请求到达，才放行一份。
            match timeout(Duration::from_millis(100), listener.accept()).await {
                Ok(accepted) => {
                    let (socket, _) = accepted.expect("接收本地连接");
                    held.push(fixture::read_request(socket).await);
                    most = most.max(held.len());
                }
                Err(_) => {
                    let (socket, path) = held.pop().expect("还有请求没到达");
                    fixture::respond(socket, &path).await;
                    served += 1;
                }
            }
        }
        println!("服务端回复 {served} 份，同时在途最多 {most} 份");
    };
    let (results, ()) = tokio::join!(fetch_all(client.clone(), urls, at_most(2), stop), serving);
    println!("收到 {} 份结果", results.expect("批次正常完成").len());
}
