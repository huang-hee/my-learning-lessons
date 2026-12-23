use serde::Serialize;
use tauri::{AppHandle, Runtime, State};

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

/// 所有命令共用的状态，由 `configure` 交给 Tauri 保管。
pub struct Desk {
    backend: Backend,
}

impl Desk {
    pub fn new(backend: Backend) -> Self {
        Self { backend }
    }
}

// region read-policy
#[tauri::command]
pub fn read_policy(
    desk: State<'_, Desk>,
    library: String,
    document: String,
    version: u32,
) -> Result<PolicyDocument, DeskError> {
    Ok(desk.backend.source.read(&library, &document, version)?)
}
// endregion read-policy

/// 窗口关闭后，停掉它发起的说明。第三步实现。
pub fn window_closed<R: Runtime>(_app: &AppHandle<R>, _label: &str) {}
