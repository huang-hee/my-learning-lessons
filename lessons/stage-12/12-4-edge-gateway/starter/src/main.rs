use std::time::Duration;

use lesson_12_4_edge_gateway::{AppState, app};
use tokio::net::TcpListener;

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let serve = std::env::args().nth(1).as_deref() == Some("serve");
    let address = if serve {
        "127.0.0.1:3034"
    } else {
        "127.0.0.1:0"
    };
    let listener = TcpListener::bind(address).await?;
    let base = format!("http://{}", listener.local_addr()?);
    let router = app(AppState::new());

    if serve {
        println!("监听 {base}");
        axum::serve(listener, router).await?;
        return Ok(());
    }

    let server = tokio::spawn(async move { axum::serve(listener, router).await });
    let result = demo(&base).await;
    server.abort();
    result
}

async fn demo(base: &str) -> Result<(), Box<dyn std::error::Error>> {
    let client = reqwest::Client::builder()
        .no_proxy()
        .timeout(Duration::from_secs(8))
        .build()?;

    println!("第 1 幕：不带凭据检查网关");
    let health = client.get(format!("{base}/healthz")).send().await?;
    print_response("GET /healthz", health).await?;

    println!("第 2 幕：回显文字，核对响应头和响应体");
    let echo = client
        .post(format!("{base}/v1/echo"))
        .body("审批演练")
        .send()
        .await?;
    print_response("POST /v1/echo", echo).await?;

    println!("第 3 幕：观察三种错误的响应形状");
    let missing = client.get(format!("{base}/missing")).send().await?;
    print_response("GET /missing", missing).await?;
    let wrong_method = client.get(format!("{base}/v1/echo")).send().await?;
    print_response("GET /v1/echo", wrong_method).await?;
    let invalid = client
        .post(format!("{base}/v1/echo"))
        .body(vec![0xff])
        .send()
        .await?;
    print_response("POST /v1/echo（非法 UTF-8）", invalid).await?;
    Ok(())
}

async fn print_response(label: &str, response: reqwest::Response) -> Result<(), reqwest::Error> {
    let status = response.status().as_u16();
    let id = response
        .headers()
        .get("x-request-id")
        .and_then(|header| header.to_str().ok())
        .unwrap_or("缺失");
    println!("{label} → {status}，x-request-id: {id}");
    let body = response.text().await?;
    if !body.is_empty() {
        println!("{body}");
    }
    Ok(())
}
