use std::time::Duration;

use axum::{Router, body::Bytes, extract::DefaultBodyLimit, routing::post};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::{TcpListener, TcpStream},
};
use tower_http::timeout::RequestBodyTimeoutLayer;

#[tokio::main]
async fn main() -> std::io::Result<()> {
    let app = Router::new()
        .route(
            "/preview",
            post(|body: Bytes| async move { format!("{} 字节", body.len()) }),
        )
        .layer(DefaultBodyLimit::max(10))
        .layer(RequestBodyTimeoutLayer::new(Duration::from_millis(200)));
    let listener = TcpListener::bind("127.0.0.1:0").await?;
    let address = listener.local_addr()?;
    tokio::spawn(async move { axum::serve(listener, app).await });

    for (what, length, body) in [
        ("5 字节", 5, "hello"),
        ("11 字节，超过上限", 11, "hello world"),
        ("说有 5 字节，只发 2 字节就不动了", 5, "he"),
    ] {
        let mut client = TcpStream::connect(address).await?;
        let head = format!("POST /preview HTTP/1.1\r\nHost: x\r\nContent-Length: {length}\r\n");
        let request = format!("{head}Connection: close\r\n\r\n{body}");
        client.write_all(request.as_bytes()).await?;
        let mut response = String::new();
        client.read_to_string(&mut response).await?;
        let status = response.lines().next().unwrap_or("连接断开，没有响应");
        println!(
            "{what}：{status}，{}",
            response.lines().last().unwrap_or("")
        );
    }
    Ok(())
}
