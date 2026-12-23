//! 更新实验用：窗口不显示，由程序替人点「检查更新」和「安装更新」，做完就退出。

use std::sync::mpsc;
use std::thread;
use std::time::{Duration, Instant};

use tauri::{App, AppHandle, Context, Manager, WebviewWindow};

/// 只有调试版带 --lab 启动时才进入实验。
pub fn enabled() -> bool {
    cfg!(debug_assertions) && std::env::args().any(|argument| argument == "--lab")
}

pub fn hide_windows(context: &mut Context) {
    for window in &mut context.config_mut().app.windows {
        window.visible = false;
        window.focus = false;
    }
}

pub fn finish(app: &AppHandle, note: &str) -> ! {
    println!("  {note}");
    app.cleanup_before_exit();
    std::process::exit(0)
}

pub fn run(app: &mut App) {
    #[cfg(target_os = "macos")]
    app.set_activation_policy(tauri::ActivationPolicy::Accessory);
    println!("启动 {}", app.package_info().version);
    let app = app.handle().clone();
    thread::spawn(move || {
        let window = app.get_webview_window("main").expect("没有主窗口");
        if !wait(&window, "document.documentElement.dataset.ready === 'true'") {
            finish(&app, "页面没有准备好");
        }
        println!("  页面已确认可用");
        page(&window, "document.querySelector('#check').click()");
        wait(&window, &format!("{STATUS} !== '正在检查…'"));
        println!("  {}", page(&window, STATUS));
        if page(&window, "document.querySelector('#install').disabled") == "false" {
            page(&window, "document.querySelector('#install').click()");
            wait(
                &window,
                "!document.querySelector('#install').disabled || !document.querySelector('#restart').disabled",
            );
            println!("  {}", page(&window, STATUS));
        }
        finish(&app, "退出");
    });
}

const STATUS: &str = "document.querySelector('#update-status').textContent";

fn wait(window: &WebviewWindow, condition: &str) -> bool {
    let begin = Instant::now();
    while begin.elapsed() < Duration::from_secs(8) {
        if page(window, condition) == "true" {
            return true;
        }
        thread::sleep(Duration::from_millis(50));
    }
    false
}

/// 在页面里求值，返回结果的文字。
fn page(window: &WebviewWindow, code: &str) -> String {
    let (sender, receiver) = mpsc::channel();
    let answered = window.eval_with_callback(code, move |value| {
        let _ = sender.send(value);
    });
    if answered.is_err() {
        return String::new();
    }
    let answer = receiver
        .recv_timeout(Duration::from_secs(2))
        .unwrap_or_default();
    answer.trim_matches('"').to_owned()
}
