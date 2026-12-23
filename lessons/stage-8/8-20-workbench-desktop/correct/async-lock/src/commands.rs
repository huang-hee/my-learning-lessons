use serde_json::{Value, json};
use tauri::async_runtime::{Mutex, spawn_blocking};
use tauri::{AppHandle, Manager, Runtime, State};

use crate::Backend;
use crate::error::AppError;
use crate::policy;
use crate::reports::{ReportDraft, ReportStore, Saved};

#[tauri::command]
pub async fn ask_policy(library: String, question: String) -> Result<policy::Answer, AppError> {
    policy::ask(&library, &question)
}

#[tauri::command]
pub async fn read_policy(
    library: String,
    document: String,
    version: u32,
) -> Result<policy::Policy, AppError> {
    policy::read(&library, &document, version)
}

fn storage<E>(_: E) -> AppError {
    AppError::new("storage", "磁盘出错")
}

fn store<R: Runtime>(app: &AppHandle<R>) -> Result<ReportStore, AppError> {
    let folder = app
        .path()
        .app_local_data_dir()
        .map_err(storage)?
        .join("reports");
    Ok(ReportStore::new(
        folder,
        app.state::<Backend>().disk.clone(),
    ))
}

#[tauri::command]
pub async fn list_reports<R: Runtime>(app: AppHandle<R>) -> Result<Saved, AppError> {
    let store = store(&app)?;
    spawn_blocking(move || store.list())
        .await
        .map_err(storage)?
        .map_err(storage)
}

/// 异步锁只 try_lock，不排队。
#[derive(Default)]
pub struct Saving(pub Mutex<()>);

fn busy<E>(_: E) -> AppError {
    AppError::new("busy", "还有一份没处理完")
}

#[tauri::command]
pub async fn save_report<R: Runtime>(
    app: AppHandle<R>,
    saving: State<'_, Saving>,
    draft: ReportDraft,
) -> Result<Value, AppError> {
    let draft = draft.checked()?;
    let guard = saving.0.try_lock().map_err(busy)?;
    let system = app.state::<Backend>().system.clone();
    let (asker, shown) = (system.clone(), draft.clone());
    if !spawn_blocking(move || asker.confirm(&shown))
        .await
        .unwrap_or(false)
    {
        return Err(AppError::new("declined", "不保存"));
    }
    let store = store(&app)?;
    let report = spawn_blocking(move || store.save(&draft))
        .await
        .map_err(storage)?
        .map_err(storage)?;
    let told = report.clone();
    let notified = spawn_blocking(move || system.notify(&told))
        .await
        .unwrap_or(false);
    drop(guard);
    Ok(json!({ "notified": notified, "report": report }))
}

#[tauri::command]
pub async fn restart_app<R: Runtime>(
    app: AppHandle<R>,
    saving: State<'_, Saving>,
) -> Result<(), AppError> {
    let _guard = saving.0.try_lock().map_err(busy)?;
    app.request_restart();
    Ok(())
}
