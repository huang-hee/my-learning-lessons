#![allow(dead_code)]

mod config;
mod db;
mod domain;
mod http;
mod model;
mod runner;
mod tools;

use std::{future::IntoFuture, time::Duration};

use tokio::net::TcpListener;

use crate::{config::Config, db::Database, runner::App};

#[tokio::main]
async fn main() {
    if let Err(error) = start().await {
        eprintln!("Agent 服务启动失败：{error}");
        std::process::exit(1);
    }
}

async fn start() -> Result<(), Box<dyn std::error::Error>> {
    let config = Config::load()?;
    let db = Database::open(&config.db_path)?;
    db.write(db::recover).await.map_err(|error| error.message)?;
    let app = App::new(config, db)?;
    // 判题每次给一个空闲端口，写在环境变量 HOST、PORT 里，这里不能写死
    let listener = TcpListener::bind((app.config.host.as_str(), app.config.port)).await?;
    eprintln!("Agent 服务监听 http://{}", listener.local_addr()?);

    let shutdown = app.shutdown.clone();
    let stop = stop_signal();
    let server = axum::serve(listener, http::router(app))
        .with_graceful_shutdown({
            let shutdown = shutdown.clone();
            async move { shutdown.cancelled().await }
        })
        .into_future();
    tokio::pin!(server);
    tokio::select! {
        outcome = &mut server => outcome?,
        _ = stop => {
            shutdown.cancel();
            // 事件流会立即退出，仍在上传请求体的连接也不能无限拖住退出。
            if let Ok(outcome) = tokio::time::timeout(Duration::from_secs(3), server).await {
                outcome?;
            }
        }
    }
    Ok(())
}

#[cfg(unix)]
async fn stop_signal() {
    use tokio::signal::unix::{SignalKind, signal};
    let mut terminate = signal(SignalKind::terminate()).expect("注册 SIGTERM 处理器");
    tokio::select! {
        _ = terminate.recv() => {},
        _ = tokio::signal::ctrl_c() => {},
    }
}

#[cfg(not(unix))]
async fn stop_signal() {
    let _ = tokio::signal::ctrl_c().await;
}
