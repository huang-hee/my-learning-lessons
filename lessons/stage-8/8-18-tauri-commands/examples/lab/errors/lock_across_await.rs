use std::sync::Mutex;
use std::time::Duration;

#[derive(Default)]
struct History(Mutex<Vec<u32>>);

#[tauri::command]
async fn sync_history(history: tauri::State<'_, History>) -> Result<usize, String> {
    let mut versions = history.0.lock().unwrap();
    tokio::time::sleep(Duration::from_millis(10)).await;
    versions.push(2);
    Ok(versions.len())
}

fn main() {
    let _ = tauri::generate_handler![sync_history]
        as fn(tauri::ipc::Invoke<tauri::test::MockRuntime>) -> bool;
}
