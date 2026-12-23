use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};

use serde::Serialize;
use tauri::{AppHandle, Manager, Runtime, State};

use crate::Backend;
use crate::error::AppError;
use crate::policy::{self, Answer, Policy};
use crate::reports::{Report, ReportDraft, ReportStore, Saved};

// region policy
/// 只读内存里的制度，不碰磁盘，用普通命令就行。
#[tauri::command]
pub fn ask_policy(library: String, question: String) -> Result<Answer, AppError> {
    policy::ask(&library, &question)
}

#[tauri::command]
pub fn read_policy(library: String, document: String, version: u32) -> Result<Policy, AppError> {
    policy::read(&library, &document, version)
}
// endregion policy

// region store
fn store<R: Runtime>(app: &AppHandle<R>, backend: &Backend) -> Result<ReportStore, AppError> {
    let data = app.path().app_local_data_dir();
    let data = data.map_err(|_| storage())?;
    Ok(ReportStore::new(
        data.join("reports"),
        Arc::clone(&backend.disk),
    ))
}

fn storage() -> AppError {
    AppError::new("storage", "本地报告读写失败，请检查磁盘后重试。")
}
// endregion store

// region list-reports
#[tauri::command]
pub async fn list_reports<R: Runtime>(
    app: AppHandle<R>,
    backend: State<'_, Backend>,
) -> Result<Saved, AppError> {
    let store = store(&app, &backend)?;
    tauri::async_runtime::spawn_blocking(move || store.list())
        .await
        .map_err(|_| storage())?
        .map_err(|_| storage())
}
// endregion list-reports

// region turn
/// 有没有报告正在等确认或写盘。
#[derive(Default)]
pub struct Saving(AtomicBool);

/// 占住保存这件事，离开作用域自动放开，中途返回错误也一样。
pub struct Turn<'a>(&'a Saving);

impl Saving {
    pub fn begin(&self) -> Result<Turn<'_>, AppError> {
        // swap 返回原来的值：原来就是 true，说明已经有人占着
        if self.0.swap(true, Ordering::AcqRel) {
            return Err(AppError::new("busy", "上一份报告还没有处理完。"));
        }
        Ok(Turn(self))
    }
}

impl Drop for Turn<'_> {
    fn drop(&mut self) {
        self.0.0.store(false, Ordering::Release);
    }
}
// endregion turn

// region save-report
#[derive(Debug, Serialize)]
pub struct Receipt {
    report: Report,
    /// 通知有没有交给操作系统。没交出去不影响报告。
    notified: bool,
}

/// 页面只能提出请求，要不要保存由用户在系统确认框里决定。
#[tauri::command]
pub async fn save_report<R: Runtime>(
    app: AppHandle<R>,
    backend: State<'_, Backend>,
    saving: State<'_, Saving>,
    draft: ReportDraft,
) -> Result<Receipt, AppError> {
    let draft = draft.checked()?;
    let _turn = saving.begin()?;
    let store = store(&app, &backend)?;
    let system = Arc::clone(&backend.system);
    tauri::async_runtime::spawn_blocking(move || {
        if !system.confirm(&draft) {
            return Err(AppError::new("declined", "没有保存。"));
        }
        let report = store.save(&draft).map_err(|_| storage())?;
        let notified = system.notify(&report);
        Ok(Receipt { report, notified })
    })
    .await
    .map_err(|_| storage())?
}
// endregion save-report

// region restart
/// 装好更新后由用户决定什么时候重启。报告没处理完就先不重启。
#[tauri::command]
pub fn restart_app<R: Runtime>(
    app: AppHandle<R>,
    saving: State<'_, Saving>,
) -> Result<(), AppError> {
    let _turn = saving.begin()?;
    app.request_restart();
    Ok(())
}
// endregion restart
