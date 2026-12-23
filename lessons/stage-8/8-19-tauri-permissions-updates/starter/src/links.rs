use std::sync::Mutex;

use tauri::{AppHandle, Manager, Runtime, State};

use crate::notes::NoteName;

/// 链接要求打开的笔记。链接可能比页面先到，先存着等页面来取。
#[derive(Default)]
pub struct Requested(Mutex<Option<NoteName>>);

/// 只认 travel-notes://open/<笔记名> 这一种写法。第二步实现。
pub fn parse(_link: &str) -> Option<NoteName> {
    None
}

/// 深链和第二次启动带来的参数都交到这里，不认识的直接忽略。第二步实现。
pub fn open<R: Runtime>(app: &AppHandle<R>, _arguments: &[String]) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

#[tauri::command]
pub fn take_requested_note(requested: State<'_, Requested>) -> Option<String> {
    let name = requested.0.lock().unwrap().take()?;
    Some(name.as_str().to_owned())
}
