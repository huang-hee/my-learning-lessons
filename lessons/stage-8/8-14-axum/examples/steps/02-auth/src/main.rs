use std::{
    io::{self, Write},
    time::Duration,
};

use lesson_8_14_axum::{AppState, app};
use serde_json::json;
use tokio::net::TcpListener;

const TOKEN: &str = "lesson-demo";

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let listener = TcpListener::bind("127.0.0.1:0").await?;
    let base = format!("http://{}", listener.local_addr()?);
    let router = app(AppState::new(TOKEN));

    if std::env::args().nth(1).as_deref() == Some("serve") {
        println!("监听 {base}");
        println!("curl -iN -H 'Authorization: Bearer {TOKEN}' {base}/v1/runs/run_travel_v2/events");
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

    println!("第 1 幕：公开的健康检查");
    let health = client.get(format!("{base}/healthz")).send().await?;
    println!("GET /healthz → {}", health.status());

    println!("第 2 幕：从路径和请求体选定制度");
    let preview_url = format!("{base}/lesson/libraries/travel/preview");
    let select = json!({"document_id": "expense-policy", "version": "v2"});
    let preview = client
        .post(&preview_url)
        .bearer_auth(TOKEN)
        .json(&select)
        .send()
        .await?;
    println!(
        "POST /lesson/libraries/travel/preview → {}",
        preview.status()
    );
    println!("{}", preview.text().await?);

    println!("第 3 幕：同一个事件地址，先不带凭据，再带凭据");
    let events_url = format!("{base}/v1/runs/run_travel_v2/events");
    let denied = client.get(&events_url).send().await?;
    println!("未带凭据 → {}", denied.status());
    let mut response = client.get(&events_url).bearer_auth(TOKEN).send().await?;
    println!("带上凭据 → {}", response.status());
    while let Some(chunk) = response.chunk().await? {
        io::stdout().write_all(&chunk)?;
        io::stdout().flush()?;
    }
    println!("响应体结束");
    Ok(())
}
