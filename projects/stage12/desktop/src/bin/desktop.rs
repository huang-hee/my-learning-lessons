#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::sync::Arc;

use stage12_desktop::{
    Action, LocalExpectation, LocalState,
    native::{Desktop, DesktopRequest, DesktopResponse, Edge},
};
use tauri::{Manager, State, WebviewUrl, WebviewWindowBuilder, webview::NewWindowResponse};

#[tauri::command]
async fn desktop_local(
    desktop: State<'_, Arc<Desktop>>,
    action: Action,
    expected: Option<LocalExpectation>,
) -> Result<LocalState, &'static str> {
    let desktop = Arc::clone(desktop.inner());
    tauri::async_runtime::spawn_blocking(move || desktop.local(action, expected))
        .await
        .map_err(|_| "无法完成桌面核对操作。")?
}

#[tauri::command]
async fn desktop_request(
    desktop: State<'_, Arc<Desktop>>,
    request: DesktopRequest,
) -> Result<DesktopResponse, &'static str> {
    let desktop = Arc::clone(desktop.inner());
    tauri::async_runtime::spawn_blocking(move || desktop.request(request))
        .await
        .map_err(|_| "无法完成桌面网关请求。")?
}

fn main() {
    let edge = Edge::from_env().unwrap_or_else(|error| {
        eprintln!("{error}");
        std::process::exit(1);
    });
    tauri::Builder::default()
        .setup(move |app| {
            let root = app.path().app_local_data_dir()?;
            app.manage(Arc::new(Desktop::open(&root, edge)?));
            WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                .title("企业智能运营工作台 · 离线核对")
                .inner_size(1160.0, 840.0)
                .incognito(true)
                .disable_drag_drop_handler()
                .on_navigation(|url| {
                    matches!(
                        (url.scheme(), url.host_str()),
                        ("tauri", Some("localhost")) | ("http", Some("tauri.localhost"))
                    ) && url.port().is_none()
                })
                .on_new_window(|_, _| NewWindowResponse::Deny)
                .on_download(|_, _| false)
                .build()?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![desktop_local, desktop_request])
        .run(tauri::generate_context!())
        .expect("无法启动桌面核对窗口");
}
