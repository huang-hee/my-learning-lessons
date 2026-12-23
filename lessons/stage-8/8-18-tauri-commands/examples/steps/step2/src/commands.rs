use std::sync::{Arc, Mutex};

use serde::Serialize;
use tauri::{AppHandle, Emitter, Runtime, State};

use crate::Backend;
use crate::policy::{PolicyDocument, PolicyError};

// region error
#[derive(Debug, Serialize)]
pub struct DeskError {
    code: &'static str,
    message: String,
}

impl DeskError {
    fn new(code: &'static str, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
        }
    }
}

impl From<PolicyError> for DeskError {
    fn from(error: PolicyError) -> Self {
        match error {
            PolicyError::Denied => Self::new("denied", "没有登记这份制度，不能读取。"),
            PolicyError::ReadFailed => Self::new("read_failed", "制度文件读不出来，请重新同步。"),
        }
    }
}
// endregion error

// region state
#[derive(Debug, Clone, Serialize)]
pub struct HistoryEntry {
    library: String,
    document: String,
    version: u32,
}

/// 所有命令共用的状态，由 `configure` 交给 Tauri 保管。
pub struct Desk {
    backend: Backend,
    history: Mutex<Vec<HistoryEntry>>,
}

impl Desk {
    pub fn new(backend: Backend) -> Self {
        Self {
            backend,
            history: Mutex::default(),
        }
    }
}
// endregion state

// region load
/// 读文件会占住线程，交给专门跑阻塞工作的线程池。
async fn load(
    desk: &Desk,
    library: String,
    document: String,
    version: u32,
) -> Result<PolicyDocument, DeskError> {
    let source = Arc::clone(&desk.backend.source);
    tauri::async_runtime::spawn_blocking(move || source.read(&library, &document, version))
        .await
        .map_err(|_| DeskError::new("read_failed", "读取中途出错，请重试。"))?
        .map_err(DeskError::from)
}
// endregion load

// region read-policy
#[tauri::command]
pub async fn read_policy<R: Runtime>(
    app: AppHandle<R>,
    desk: State<'_, Desk>,
    library: String,
    document: String,
    version: u32,
) -> Result<PolicyDocument, DeskError> {
    let policy = load(&desk, library, document, version).await?;
    let entry = HistoryEntry {
        library: policy.library.clone(),
        document: policy.document.clone(),
        version: policy.version,
    };
    desk.history.lock().unwrap().push(entry.clone());
    // 通知发不出去不影响这次读取
    let _ = app.emit("policy-read", entry);
    Ok(policy)
}
// endregion read-policy

// region history
#[tauri::command]
pub fn reading_history(desk: State<'_, Desk>) -> Vec<HistoryEntry> {
    desk.history.lock().unwrap().iter().rev().cloned().collect()
}
// endregion history

/// 窗口关闭后，停掉它发起的说明。第三步实现。
pub fn window_closed<R: Runtime>(_app: &AppHandle<R>, _label: &str) {}
