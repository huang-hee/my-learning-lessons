use semver::Version;
use serde::Serialize;
use tauri::ipc::Channel;
use tauri::{AppHandle, Runtime, State};

use crate::Backend;
use crate::error::AppError;

/// 更新进行到哪一步，由 `configure` 交给 Tauri 保管。第三步补上内容。
#[derive(Default)]
pub struct Updates {}

// region message
#[derive(Debug, Clone, Serialize)]
pub struct NewVersion {
    version: String,
    notes: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum UpdateEvent {
    Downloading { received: usize, total: Option<u64> },
    Verified,
    Installed { version: String },
}
// endregion message

/// 稳定通道：版本更高，并且不是预发布版。第三步实现。
pub fn is_newer_stable(_current: &Version, _candidate: &Version) -> bool {
    false
}

/// 查有没有新版本。第三步实现。
#[tauri::command]
pub async fn check_update<R: Runtime>(
    _app: AppHandle<R>,
    _backend: State<'_, Backend>,
    _updates: State<'_, Updates>,
) -> Result<Option<NewVersion>, AppError> {
    Err(AppError::new("todo", "还没有实现。"))
}

/// 下载、核对签名、安装。第三步实现。
#[tauri::command]
pub async fn install_update<R: Runtime>(
    _app: AppHandle<R>,
    _backend: State<'_, Backend>,
    _updates: State<'_, Updates>,
    _on_event: Channel<UpdateEvent>,
) -> Result<(), AppError> {
    Err(AppError::new("todo", "还没有实现。"))
}

// region restart
/// 页面画出来以后调用一次，表示这个版本能用。
#[tauri::command]
pub fn confirm_started<R: Runtime>(
    app: AppHandle<R>,
    backend: State<'_, Backend>,
) -> Result<(), AppError> {
    let failed = |_| AppError::new("save_failed", "没能记下这次启动。");
    backend.guard(&app)?.settle().map_err(failed)
}

/// 用户决定什么时候重启。运行中的旧版不受安装影响。
#[tauri::command]
pub fn restart_app<R: Runtime>(app: AppHandle<R>) {
    app.request_restart();
}
// endregion restart
