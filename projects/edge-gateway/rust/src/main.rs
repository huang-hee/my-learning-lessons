mod auth;
mod bff;
mod config;
mod http;
mod jwks;
mod policy;
mod serve;
mod upstream;

use std::{io, process, sync::Arc};

use config::Config;
use http::AppState;
use tokio::net::TcpListener;

#[tokio::main]
async fn main() {
    if let Err(error) = run().await {
        eprintln!("Edge Gateway 启动失败：{error}");
        process::exit(1);
    }
    // 不等运行时析构：它会等还没返回的域名解析，停机期限就失效了
    process::exit(0);
}

async fn run() -> Result<(), String> {
    let config = Config::from_env()?;
    let limits = config.serve_limits;
    // 先登记信号再监听，端口一就绪就能正常停机
    let stop = stop_signal().map_err(|error| format!("登记停止信号出错，{error}"))?;
    let listener = bind(&config.host, config.port).await?;
    let address = listener
        .local_addr()
        .map_err(|error| format!("读取监听地址出错，{error}"))?;
    let router = http::router(Arc::new(AppState::new(config)));
    eprintln!("edge-gateway-rust listening on http://{address}");
    serve::serve(listener, router, limits, stop).await;
    Ok(())
}

/// `host` 可以是 IP 或主机名。主机名解析出多个地址时，用第一个能监听的。
async fn bind(host: &str, port: u16) -> Result<TcpListener, String> {
    TcpListener::bind((host, port))
        .await
        .map_err(|error| format!("无法监听 HOST={host}、PORT={port}，{error}"))
}

#[cfg(unix)]
fn stop_signal() -> io::Result<impl Future<Output = ()>> {
    use tokio::signal::unix::{SignalKind, signal};
    let mut terminate = signal(SignalKind::terminate())?;
    let mut interrupt = signal(SignalKind::interrupt())?;
    Ok(async move {
        tokio::select! {
            _ = terminate.recv() => {}
            _ = interrupt.recv() => {}
        }
    })
}

#[cfg(windows)]
fn stop_signal() -> io::Result<impl Future<Output = ()>> {
    let mut interrupt = tokio::signal::windows::ctrl_c()?;
    Ok(async move {
        interrupt.recv().await;
    })
}
