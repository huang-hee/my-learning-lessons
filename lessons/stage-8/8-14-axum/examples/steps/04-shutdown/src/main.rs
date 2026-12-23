//! 已经写好，不用改：默认依次演示每一幕，加参数 serve 时一直监听。
use std::{
    io::{self, Write},
    time::Duration,
};

use lesson_8_14_axum::{Access, AppState, app, serve};
use reqwest::{Client, Response};
use serde_json::json;
use tokio::{
    net::{TcpListener, TcpStream},
    sync::oneshot,
    time::{sleep, timeout},
};

const TOKEN: &str = "lesson-demo";

type Failure = Box<dyn std::error::Error>;

#[tokio::main]
async fn main() -> Result<(), Failure> {
    let listener = TcpListener::bind("127.0.0.1:0").await?;
    let address = listener.local_addr()?;
    let base = format!("http://{address}");

    if std::env::args().nth(1).as_deref() == Some("serve") {
        println!("监听 {base}，按 Ctrl+C 停机");
        println!("curl -iN -H 'Authorization: Bearer {TOKEN}' {base}/v1/runs/run_travel_v2/events");
        let state = AppState::new(TOKEN).with_log(print_log);
        return Ok(serve(listener, state, stop_signal(), Duration::from_secs(10)).await?);
    }

    let router = app(AppState::new(TOKEN).with_log(print_log));
    let server = tokio::spawn(async move { axum::serve(listener, router).await });
    let result = tour(&base).await;
    server.abort();
    result?;
    shutdown_tour().await
}

fn print_log(access: Access) {
    let Access {
        request_id,
        method,
        path,
        status,
        detail,
        ..
    } = access;
    // 自动生成的编号后半段每次不同，演示时不显示。
    let short = match request_id.rsplit_once('-') {
        Some((head, _)) if head.starts_with("req-") => head,
        _ => &request_id,
    };
    let detail = detail.map_or(String::new(), |detail| format!("　原因：{detail}"));
    println!("  [日志] {short} {method} {path} {status}{detail}");
}

async fn stop_signal() {
    #[cfg(unix)]
    {
        use tokio::signal::unix::{SignalKind, signal};
        let mut terminate = signal(SignalKind::terminate()).expect("注册 SIGTERM 失败");
        tokio::select! {
            _ = terminate.recv() => {}
            _ = tokio::signal::ctrl_c() => {}
        }
    }
    #[cfg(not(unix))]
    {
        let _ = tokio::signal::ctrl_c().await;
    }
}

fn client() -> Result<Client, Failure> {
    Ok(Client::builder()
        .no_proxy()
        .pool_max_idle_per_host(0)
        .timeout(Duration::from_secs(8))
        .build()?)
}

async fn tour(base: &str) -> Result<(), Failure> {
    let client = client()?;
    println!("第 1 幕：从路径和请求体选定制度");
    show(client.get(format!("{base}/healthz")).send().await?).await?;
    let preview = client
        .post(format!("{base}/lesson/libraries/travel/preview"))
        .bearer_auth(TOKEN)
        .header("x-request-id", "web-42");
    let input = json!({"document_id": "expense-policy", "version": "v2"});
    show(preview.try_clone().unwrap().json(&input).send().await?).await?;

    println!("第 2 幕：失败都是同一种错误体");
    show(preview.json(&json!({"version": 2})).send().await?).await?;
    let events = |run: &str| client.get(format!("{base}/v1/runs/{run}/events"));
    show(events("run_travel_v2").send().await?).await?;
    show(events("run_travel_v1").bearer_auth(TOKEN).send().await?).await?;

    println!("第 3 幕：逐段收到的事件流");
    let mut response = events("run_travel_v2").bearer_auth(TOKEN).send().await?;
    while let Some(chunk) = response.chunk().await? {
        io::stdout().write_all(&chunk)?;
        io::stdout().flush()?;
    }
    Ok(())
}

async fn show(response: Response) -> Result<(), Failure> {
    let status = response.status();
    let body = response.text().await?;
    println!("{status} {body}");
    Ok(())
}

async fn shutdown_tour() -> Result<(), Failure> {
    println!("第 4 幕：停机时，读到一半的流怎么办");
    let listener = TcpListener::bind("127.0.0.1:0").await?;
    let address = listener.local_addr()?;
    let (stop, stopped) = oneshot::channel::<()>();
    let stopped = async move {
        let _ = stopped.await;
    };
    let state = AppState::new(TOKEN);
    let server = tokio::spawn(serve(listener, state, stopped, Duration::from_secs(5)));

    let url = format!("http://{address}/v1/runs/run_travel_v2/events");
    let mut response = client()?.get(url).bearer_auth(TOKEN).send().await?;
    let _ = stop.send(());
    println!("发出停机信号");
    let mut refused = false;
    for _ in 0..50 {
        refused = TcpStream::connect(address).await.is_err();
        if refused {
            break;
        }
        sleep(Duration::from_millis(5)).await;
    }
    println!(
        "新连接：{}",
        if refused {
            "被拒绝"
        } else {
            "仍然能连上"
        }
    );
    let mut text = String::new();
    while let Some(chunk) = response.chunk().await? {
        text.push_str(&String::from_utf8_lossy(&chunk));
    }
    let finished = text.contains("event: run.completed");
    println!(
        "已打开的流：{}",
        if finished {
            "收到了 run.completed"
        } else {
            "中途断了"
        }
    );
    let returned = timeout(Duration::from_secs(1), server).await.is_ok();
    println!(
        "serve：{}",
        if returned {
            "已返回"
        } else {
            "1 秒后还没有返回"
        }
    );
    Ok(())
}
