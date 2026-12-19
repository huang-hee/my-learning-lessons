use std::path::PathBuf;

use serde::Serialize;
use tauri::State;
use travel_policy::{PolicyError, read_policy as read_sample};

struct SampleDirectory(PathBuf);

#[derive(Serialize)]
struct PolicyResponse {
    library: &'static str,
    document: &'static str,
    version: u32,
    text: String,
}

#[tauri::command]
async fn read_policy(
    samples: State<'_, SampleDirectory>,
    library: String,
    document: String,
    version: u32,
) -> Result<PolicyResponse, &'static str> {
    let root = samples.0.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let policy =
            read_sample(&root, &library, &document, version).map_err(|error| match error {
                PolicyError::Denied => "DENIED",
                PolicyError::ReadFailed => "READ_FAILED",
            })?;
        Ok(PolicyResponse {
            library: policy.library,
            document: policy.document,
            version: policy.version,
            text: policy.text,
        })
    })
    .await
    .map_err(|_| "READ_FAILED")?
}

fn main() {
    let Some(root) = std::env::args_os().nth(1) else {
        eprintln!("请从课程启动器运行桌面示例。");
        std::process::exit(2);
    };
    tauri::Builder::default()
        .manage(SampleDirectory(root.into()))
        .invoke_handler(tauri::generate_handler![read_policy])
        .run(tauri::generate_context!())
        .expect("无法启动 Tauri 桌面示例");
}
