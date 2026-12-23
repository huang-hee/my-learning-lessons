use std::path::{Path, PathBuf};
use std::sync::{Mutex, PoisonError};
use std::{fs, io};

use tauri::{AppHandle, Emitter, Manager, Runtime};

use crate::error::AppError;

/// 一篇笔记最多 64 KiB。
pub const MAX_BYTES: usize = 64 * 1024;

// region name
/// 核对过的笔记名。拿到这个类型，就不用再检查它能不能当文件名。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NoteName(String);

impl NoteName {
    /// 只收 1 到 40 个小写字母、数字和连字符，Windows 留给设备的名字除外。
    pub fn parse(text: &str) -> Option<Self> {
        let allowed = |byte: u8| byte.is_ascii_lowercase() || byte.is_ascii_digit() || byte == b'-';
        let valid = (1..=40).contains(&text.len()) && text.bytes().all(allowed);
        // com1 到 com9、lpt1 到 lpt9 是串口和并口
        let port = text.strip_prefix("com").or(text.strip_prefix("lpt"));
        let device = ["con", "prn", "aux", "nul"].contains(&text)
            || port
                .is_some_and(|number| number.len() == 1 && number.as_bytes()[0].is_ascii_digit());
        (valid && !device).then(|| Self(text.to_owned()))
    }

    pub fn as_str(&self) -> &str {
        &self.0
    }
}
// endregion name

/// 笔记都放在应用数据目录的 notes 里。
pub fn notes_dir<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, AppError> {
    let data = app
        .path()
        .app_data_dir()
        .map_err(|_| AppError::new("save_failed", "找不到应用数据目录。"))?;
    Ok(data.join("notes"))
}

// region save-note
#[tauri::command]
pub async fn save_note<R: Runtime>(
    app: AppHandle<R>,
    name: String,
    text: String,
) -> Result<(), AppError> {
    let Some(name) = NoteName::parse(&name) else {
        return Err(AppError::new(
            "invalid_name",
            "名称只能用小写字母、数字和连字符，最多 40 个。",
        ));
    };
    if text.len() > MAX_BYTES {
        return Err(AppError::new("too_large", "一篇笔记最多 64 KiB。"));
    }
    let folder = notes_dir(&app)?;
    let file = name.clone();
    tauri::async_runtime::spawn_blocking(move || write(&folder, &file, &text))
        .await
        .map_err(|_| AppError::new("save_failed", "保存中断了。"))?
        .map_err(|_| AppError::new("save_failed", "笔记没有保存成功。"))?;
    let _ = app.emit("note-saved", name.as_str());
    Ok(())
}
// endregion save-note

// region write
/// 几次保存排队写。同一篇的临时文件只有一个，同时写会混在一起。
static WRITING: Mutex<()> = Mutex::new(());

/// 先写临时文件再改名，读的人看到的总是完整的一篇。
fn write(folder: &Path, name: &NoteName, text: &str) -> io::Result<()> {
    let _turn = WRITING.lock().unwrap_or_else(PoisonError::into_inner);
    fs::create_dir_all(folder)?;
    let draft = folder.join(format!(".{}.tmp", name.as_str()));
    fs::write(&draft, text)?;
    fs::rename(draft, folder.join(format!("{}.txt", name.as_str())))
}
// endregion write
