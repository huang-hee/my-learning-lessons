use std::path::PathBuf;
use std::sync::Mutex;

use serde_json::{Value, json};
use tauri::{AppHandle, Manager, Runtime, State, async_runtime::spawn_blocking};

use crate::error::AppError;
use crate::reports::{self, ReportDraft};
use crate::{Backend, policy};

type Outcome<T> = Result<T, AppError>;

#[tauri::command(async)]
pub fn ask_policy(library: &str, question: &str) -> Outcome<policy::Answer> {
    policy::ask(library, question)
}

#[tauri::command(async)]
pub fn read_policy(library: &str, document: &str, version: u32) -> Outcome<policy::Policy> {
    policy::read(library, document, version)
}

fn broken<E>(_: E) -> AppError {
    AppError::new("storage", "读写失败")
}

fn folder<R: Runtime>(app: &AppHandle<R>) -> Outcome<PathBuf> {
    app.path()
        .app_local_data_dir()
        .map(|data| data.join("reports"))
        .map_err(broken)
}

#[tauri::command]
pub async fn list_reports<R: Runtime>(app: AppHandle<R>) -> Outcome<Value> {
    spawn_blocking(move || {
        let disk = app.state::<Backend>().disk.clone();
        let (reports, damaged) = reports::list(&folder(&app)?, &*disk).map_err(broken)?;
        Ok(json!({ "reports": reports, "damaged": damaged }))
    })
    .await
    .map_err(broken)?
}

#[derive(Default)]
pub struct Working(pub Mutex<bool>);

#[tauri::command]
pub async fn save_report<R: Runtime>(app: AppHandle<R>, draft: ReportDraft) -> Outcome<Value> {
    let draft = reports::check(draft).ok_or(AppError::new("invalid_report", "内容不对"))?;
    {
        let state = app.state::<Working>();
        let mut working = state.0.lock().unwrap();
        if *working {
            return Err(AppError::new("busy", "还没处理完"));
        }
        *working = true;
    }
    let handle = app.clone();
    let done = spawn_blocking(move || {
        let backend = handle.state::<Backend>();
        if !backend.system.confirm(&draft) {
            return Err(AppError::new("declined", "没有保存"));
        }
        let report = reports::save(&folder(&handle)?, &*backend.disk, draft).map_err(broken)?;
        Ok(json!({ "notified": backend.system.notify(&report), "report": report }))
    })
    .await;
    *app.state::<Working>().0.lock().unwrap() = false;
    done.map_err(broken)?
}

#[tauri::command]
pub async fn restart_app<R: Runtime>(
    app: AppHandle<R>,
    working: State<'_, Working>,
) -> Outcome<()> {
    if *working.0.lock().unwrap() {
        return Err(AppError::new("busy", "还没处理完"));
    }
    app.request_restart();
    Ok(())
}
