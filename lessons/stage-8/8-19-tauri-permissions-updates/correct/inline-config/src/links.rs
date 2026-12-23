use std::sync::Mutex;

use tauri::{AppHandle, Emitter, Manager, Runtime, State};

use crate::notes::NoteName;

#[derive(Default)]
pub struct Requested(Mutex<Vec<NoteName>>);

/// 不用 Url：前缀后面只剩一个名称才算数。
pub fn parse(link: &str) -> Option<NoteName> {
    link.strip_prefix("travel-notes://open/")
        .and_then(NoteName::parse)
}

pub fn open<R: Runtime>(app: &AppHandle<R>, arguments: &[String]) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show().and_then(|()| window.set_focus());
    }
    for name in arguments.iter().filter_map(|text| parse(text)).take(1) {
        let state = app.state::<Requested>();
        *state.0.lock().unwrap() = vec![name];
        let _ = app.emit("note-requested", ());
    }
}

#[tauri::command]
pub async fn take_requested_note(requested: State<'_, Requested>) -> Result<Option<String>, ()> {
    Ok(requested
        .0
        .lock()
        .unwrap()
        .pop()
        .map(|name| name.as_str().into()))
}
