use std::sync::Mutex;

use command_lab::{open_page, show};
use serde_json::json;
use tauri::State;
use tauri::test::{mock_builder, mock_context, noop_assets};

// region state
#[derive(Default)]
struct Counter(Mutex<u32>);

#[tauri::command]
fn count(counter: State<'_, Counter>) -> u32 {
    let mut value = counter.0.lock().unwrap();
    *value += 1;
    *value
}

#[tauri::command]
fn count_wrong_type(counter: State<'_, Mutex<u32>>) -> u32 {
    *counter.lock().unwrap()
}
// endregion state

fn main() {
    let app = mock_builder()
        .manage(Counter::default())
        .invoke_handler(tauri::generate_handler![count, count_wrong_type])
        .build(mock_context(noop_assets()))
        .expect("无法创建应用");
    let (main, history) = (open_page(&app, "main"), open_page(&app, "history"));
    show(&main, "count", json!({}));
    show(&history, "count", json!({}));
    show(&main, "count_wrong_type", json!({}));
}
