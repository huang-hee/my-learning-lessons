use std::sync::Mutex;

use tauri::{AppHandle, Emitter, Manager, Runtime, State, Url};

use crate::notes::NoteName;

/// 链接要求打开的笔记。链接可能比页面先到，先存着等页面来取。
#[derive(Default)]
pub struct Requested(Mutex<Option<NoteName>>);

// region parse
/// 只认 travel-notes://open/<笔记名> 这一种写法。
pub fn parse(link: &str) -> Option<NoteName> {
    let url = Url::parse(link).ok()?;
    let plain = url.query().is_none() && url.fragment().is_none() && url.port().is_none();
    if url.scheme() != "travel-notes" || url.host_str() != Some("open") || !plain {
        return None;
    }
    NoteName::parse(url.path().strip_prefix('/')?)
}
// endregion parse

// region open
/// 深链和第二次启动带来的参数都交到这里，不认识的直接忽略。
pub fn open<R: Runtime>(app: &AppHandle<R>, arguments: &[String]) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
    let Some(name) = arguments.iter().find_map(|argument| parse(argument)) else {
        return;
    };
    *app.state::<Requested>().0.lock().unwrap() = Some(name);
    // 只提醒，不带名称：哪个窗口的 listen 都可能听到
    let _ = app.emit_to("main", "note-requested", ());
}

#[tauri::command]
pub fn take_requested_note(requested: State<'_, Requested>) -> Option<String> {
    let name = requested.0.lock().unwrap().take()?;
    Some(name.as_str().to_owned())
}
// endregion open
