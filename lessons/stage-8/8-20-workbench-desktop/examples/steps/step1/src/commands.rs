use crate::error::AppError;
use crate::policy::{self, Answer, Policy};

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
