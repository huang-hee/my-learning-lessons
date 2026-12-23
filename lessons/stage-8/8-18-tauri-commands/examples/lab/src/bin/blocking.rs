use std::thread;
use std::time::{Duration, Instant};

use command_lab::{open_page, start};
use serde_json::json;
use tauri::test::{mock_builder, mock_context, noop_assets};

const NAP: Duration = Duration::from_millis(600);

// region commands
#[tauri::command]
fn plain() {
    thread::sleep(NAP);
}

#[tauri::command]
async fn only_async() {
    thread::sleep(NAP);
}

#[tauri::command]
async fn on_blocking_pool() -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(|| thread::sleep(NAP))
        .await
        .map_err(|error| error.to_string())
}
// endregion commands

fn main() {
    // region runtime
    // 换成只有 2 个工作线程的运行时，让「线程被占满」在任何电脑上都看得见
    let runtime = tokio::runtime::Builder::new_multi_thread()
        .worker_threads(2)
        .enable_all()
        .build()
        .expect("无法创建运行时");
    tauri::async_runtime::set(runtime.handle().clone());
    // endregion runtime

    let app = mock_builder()
        .invoke_handler(tauri::generate_handler![
            plain,
            only_async,
            on_blocking_pool
        ])
        .build(mock_context(noop_assets()))
        .expect("无法创建应用");
    let page = open_page(&app, "main");

    // region measure
    for command in ["plain", "only_async", "on_blocking_pool"] {
        let begin = Instant::now();
        let first = start(&page, command, json!({}));
        let second = start(&page, command, json!({}));
        let main_thread = begin.elapsed();

        let (sender, receiver) = std::sync::mpsc::channel();
        let asked = Instant::now();
        tauri::async_runtime::spawn(async move { sender.send(asked.elapsed()) });
        let other_task = receiver.recv().expect("空任务没有运行");

        let _ = (first.recv(), second.recv());
        println!(
            "{command:<17} 主线程停了 {:>4} 毫秒，别的异步任务等了 {:>4} 毫秒",
            main_thread.as_millis(),
            other_task.as_millis()
        );
    }
    // endregion measure
}
