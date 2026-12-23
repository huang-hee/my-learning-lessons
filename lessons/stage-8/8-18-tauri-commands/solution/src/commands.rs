use std::collections::HashMap;
use std::sync::{Arc, Mutex};

use serde::Serialize;
use tauri::ipc::Channel;
use tauri::{AppHandle, Emitter, Manager, Runtime, State, WebviewWindow};
use tokio::sync::oneshot;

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

// region state
#[derive(Debug, Clone, Serialize)]
pub struct HistoryEntry {
    library: String,
    document: String,
    version: u32,
}

struct Explaining {
    window: String,
    stop: oneshot::Sender<()>,
}

/// 所有命令共用的状态，由 `configure` 交给 Tauri 保管。
pub struct Desk {
    backend: Backend,
    history: Mutex<Vec<HistoryEntry>>,
    explaining: Mutex<HashMap<String, Explaining>>,
}

impl Desk {
    pub fn new(backend: Backend) -> Self {
        Self {
            backend,
            history: Mutex::default(),
            explaining: Mutex::default(),
        }
    }
}
// endregion state

// region load
/// 读文件会占住线程，交给专门跑阻塞工作的线程池。
async fn load(
    desk: &Desk,
    library: String,
    document: String,
    version: u32,
) -> Result<PolicyDocument, DeskError> {
    let source = Arc::clone(&desk.backend.source);
    tauri::async_runtime::spawn_blocking(move || source.read(&library, &document, version))
        .await
        .map_err(|_| DeskError::new("read_failed", "读取中途出错，请重试。"))?
        .map_err(DeskError::from)
}
// endregion load

// region read-policy
#[tauri::command]
pub async fn read_policy<R: Runtime>(
    app: AppHandle<R>,
    desk: State<'_, Desk>,
    library: String,
    document: String,
    version: u32,
) -> Result<PolicyDocument, DeskError> {
    let policy = load(&desk, library, document, version).await?;
    let entry = HistoryEntry {
        library: policy.library.clone(),
        document: policy.document.clone(),
        version: policy.version,
    };
    desk.history.lock().unwrap().push(entry.clone());
    // 通知发不出去不影响这次读取
    let _ = app.emit("policy-read", entry);
    Ok(policy)
}
// endregion read-policy

// region history
#[tauri::command]
pub fn reading_history(desk: State<'_, Desk>) -> Vec<HistoryEntry> {
    desk.history.lock().unwrap().iter().rev().cloned().collect()
}
// endregion history

// region event
#[derive(Clone, Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum ExplainEvent {
    Started,
    Delta { text: String },
    Done { version: u32 },
    Stopped,
}
// endregion event

// region explain
#[tauri::command]
pub async fn explain_policy<R: Runtime>(
    window: WebviewWindow<R>,
    desk: State<'_, Desk>,
    run_id: String,
    library: String,
    document: String,
    version: u32,
    on_event: Channel<ExplainEvent>,
) -> Result<(), DeskError> {
    let (stop, stopped) = oneshot::channel();
    {
        let mut explaining = desk.explaining.lock().unwrap();
        if explaining.contains_key(&run_id) {
            return Err(DeskError::new("busy", "这次说明还在生成。"));
        }
        let window = window.label().to_owned();
        explaining.insert(run_id.clone(), Explaining { window, stop });
    }

    tokio::select! {
        biased;
        // 停止的一方已经移走登记。走到这里，没跑完的 forward 被丢弃，生成方随之停下
        _ = stopped => {
            let _ = on_event.send(ExplainEvent::Stopped);
            Ok(())
        }
        result = forward(&desk, library, document, version, &on_event) => {
            desk.explaining.lock().unwrap().remove(&run_id);
            result
        }
    }
}
// endregion explain

// region forward
/// 把生成的文字一段段转给页面，发不出去就结束。
async fn forward(
    desk: &Desk,
    library: String,
    document: String,
    version: u32,
    on_event: &Channel<ExplainEvent>,
) -> Result<(), DeskError> {
    let closed = |_| DeskError::new("closed", "页面已经离开。");
    let policy = load(desk, library, document, version).await?;
    let mut pieces = desk.backend.drafter.draft(&policy);
    on_event.send(ExplainEvent::Started).map_err(closed)?;
    while let Some(text) = pieces.recv().await {
        on_event
            .send(ExplainEvent::Delta { text })
            .map_err(closed)?;
    }
    on_event
        .send(ExplainEvent::Done { version })
        .map_err(closed)
}
// endregion forward

// region stop
#[tauri::command]
pub fn stop_explaining(desk: State<'_, Desk>, run_id: String) -> bool {
    match desk.explaining.lock().unwrap().remove(&run_id) {
        Some(explaining) => explaining.stop.send(()).is_ok(),
        None => false,
    }
}
// endregion stop

// region window-closed
/// 窗口关闭后，停掉它发起的说明。
pub fn window_closed<R: Runtime>(app: &AppHandle<R>, label: &str) {
    let desk = app.state::<Desk>();
    // 被移除的登记里带着发送端，丢掉它，等待的一方就会收到通知
    desk.explaining
        .lock()
        .unwrap()
        .retain(|_, explaining| explaining.window != label);
}
// endregion window-closed
