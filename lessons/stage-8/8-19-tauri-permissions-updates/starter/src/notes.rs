use std::path::PathBuf;

use tauri::{AppHandle, Manager, Runtime};

use crate::error::AppError;

/// 一篇笔记最多 64 KiB。
pub const MAX_BYTES: usize = 64 * 1024;

/// 核对过的笔记名。拿到这个类型，就不用再检查它能不能当文件名。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NoteName(String);

impl NoteName {
    /// 只收 1 到 40 个小写字母、数字和连字符。第二步实现。
    pub fn parse(_text: &str) -> Option<Self> {
        None
    }

    pub fn as_str(&self) -> &str {
        &self.0
    }
}

/// 笔记都放在应用数据目录的 notes 里。
pub fn notes_dir<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, AppError> {
    let data = app
        .path()
        .app_data_dir()
        .map_err(|_| AppError::new("save_failed", "找不到应用数据目录。"))?;
    Ok(data.join("notes"))
}

/// 保存一篇笔记，写好后广播 note-saved。第二步实现。
#[tauri::command]
pub async fn save_note<R: Runtime>(
    _app: AppHandle<R>,
    _name: String,
    _text: String,
) -> Result<(), AppError> {
    Err(AppError::new("todo", "还没有实现。"))
}
