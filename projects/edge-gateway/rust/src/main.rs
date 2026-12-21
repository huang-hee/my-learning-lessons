mod auth;
mod bff;
mod config;
mod http;
mod policy;

use std::{
    net::{IpAddr, SocketAddr},
    sync::Arc,
};

use axum::Router;
use config::Config;
use http::AppState;

#[tokio::main]
async fn main() {
    let config = Config::from_env().unwrap_or_else(|error| {
        eprintln!("{error}");
        std::process::exit(1);
    });
    let host = config.host.parse::<IpAddr>().expect("HOST 必须是 IP 地址");
    let address = SocketAddr::from((host, config.port));
    let state = Arc::new(AppState::new(config));
    let router: Router = http::router(state);
    let listener = tokio::net::TcpListener::bind(address)
        .await
        .expect("绑定 Edge Gateway 监听地址失败");
    let address = listener
        .local_addr()
        .expect("读取 Edge Gateway 监听地址失败");
    eprintln!("edge-gateway-rust listening on http://{address}");
    axum::serve(listener, router)
        .await
        .expect("Edge Gateway 运行失败");
}
