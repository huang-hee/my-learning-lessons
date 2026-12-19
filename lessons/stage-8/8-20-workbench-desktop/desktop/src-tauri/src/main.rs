#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::{path::PathBuf, sync::Mutex};

use tauri::{AppHandle, Manager, State, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_notification::NotificationExt;
use workbench_desktop_core::{
    Answer, Desktop, FileStore, Notice, Notifier, Policy, Receipt, Report, ReportDraft,
};

struct SystemNotice(Option<AppHandle>);

impl Notifier for SystemNotice {
    fn report_saved(&self) -> Notice {
        let Some(app) = &self.0 else {
            return Notice::Unavailable;
        };
        let sent = app
            .notification()
            .builder()
            .title("Agent 工作台")
            .body("一份差旅核对报告已保存。")
            .show();
        if sent.is_ok() {
            Notice::Submitted
        } else {
            Notice::Unavailable
        }
    }
}

type Workbench = Mutex<Desktop<SystemNotice>>;

#[tauri::command]
fn ask_policy(library: String, question: String) -> Result<Answer, String> {
    workbench_desktop_core::ask_policy(&library, &question).map_err(|error| error.to_string())
}

#[tauri::command]
fn read_policy(library: String, document: String, version: u32) -> Result<Policy, String> {
    workbench_desktop_core::read_policy(&library, &document, version)
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn prepare_report(
    state: State<'_, Workbench>,
    action: String,
    draft: ReportDraft,
) -> Result<String, String> {
    state
        .lock()
        .map_err(|_| "无法访问工作台状态。")?
        .prepare(&action, draft)
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn resolve_report(
    state: State<'_, Workbench>,
    id: String,
    approved: bool,
) -> Result<Option<Receipt>, String> {
    let mut workbench = state.lock().map_err(|_| "无法访问工作台状态。")?;
    if approved {
        workbench
            .confirm(&id)
            .map(Some)
            .map_err(|error| error.to_string())
    } else {
        workbench
            .reject(&id)
            .map(|()| None)
            .map_err(|error| error.to_string())
    }
}

#[tauri::command]
fn list_reports(state: State<'_, Workbench>) -> Result<Vec<Report>, String> {
    state
        .lock()
        .map_err(|_| "无法访问工作台状态。")?
        .reports()
        .map_err(|error| error.to_string())
}

fn smoke_root() -> std::io::Result<Option<PathBuf>> {
    let Some(value) = std::env::var_os("WORKBENCH_SMOKE_DIR") else {
        return Ok(None);
    };
    let root = std::fs::canonicalize(value)?;
    let temp = std::fs::canonicalize(std::env::temp_dir())?;
    if root == temp || !root.starts_with(&temp) || !root.is_dir() {
        return Err(std::io::Error::other(
            "烟雾测试需要操作系统临时目录中的独立子目录。",
        ));
    }
    Ok(Some(root))
}

fn main() {
    let root = smoke_root().expect("无法使用隔离数据目录");
    let mut app = tauri::Builder::default();
    if root.is_none() {
        app = app.plugin(tauri_plugin_notification::init());
    }

    app.setup(move |app| {
        let (storage, notice) = match &root {
            Some(dir) => (dir.clone(), SystemNotice(None)),
            None => (
                app.path().app_local_data_dir()?,
                SystemNotice(Some(app.handle().clone())),
            ),
        };
        app.manage(Mutex::new(Desktop::new(
            FileStore::new(storage.join("reports")),
            notice,
        )));
        let mut window =
            WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                .title("Agent 工作台 · 离线差旅核对")
                .inner_size(1160.0, 840.0)
                .on_navigation(|url| {
                    (url.scheme() == "tauri" && url.host_str() == Some("localhost"))
                        || (url.scheme() == "http" && url.host_str() == Some("tauri.localhost"))
                });
        if let Some(dir) = &root {
            window = window
                .data_directory(dir.join("webview"))
                .incognito(true)
                .initialization_script("window.__WORKBENCH_ISOLATED__ = true;");
        }
        window.build()?;
        Ok(())
    })
    .invoke_handler(tauri::generate_handler![
        ask_policy,
        read_policy,
        prepare_report,
        resolve_report,
        list_reports
    ])
    .run(tauri::generate_context!())
    .expect("无法启动 Agent 工作台");
}
