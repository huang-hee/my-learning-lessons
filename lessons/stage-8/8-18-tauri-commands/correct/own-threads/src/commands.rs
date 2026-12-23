//! 另一种写法：状态分成两个类型，手写 Serialize，std 线程读盘，watch 通道停止。
use std::collections::BTreeMap;
use std::sync::{Arc, RwLock};

use serde::ser::{Serialize, SerializeStruct, Serializer};
use tauri::ipc::Channel;
use tauri::{Emitter, Manager, Runtime, State, Webview};
use tokio::sync::{oneshot, watch};

use crate::Backend;
use crate::policy::{PolicyDocument, PolicyError};

#[derive(Debug)]
pub enum Failure {
    Source(PolicyError),
    Busy,
}

impl std::fmt::Display for Failure {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(match self {
            Self::Source(PolicyError::Denied) => "这份制度不能读",
            Self::Source(PolicyError::ReadFailed) => "这份制度读不出来",
            Self::Busy => "正在生成",
        })
    }
}

impl Serialize for Failure {
    fn serialize<S: Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        let code = match self {
            Self::Source(PolicyError::Denied) => "denied",
            Self::Source(PolicyError::ReadFailed) => "read_failed",
            Self::Busy => "busy",
        };
        let mut o = s.serialize_struct("Failure", 3)?;
        o.serialize_field("message", &self.to_string())?;
        o.serialize_field("code", code)?;
        o.serialize_field("retryable", &false)?;
        o.end()
    }
}

#[derive(Clone, serde::Serialize)]
pub struct Entry {
    version: u32,
    document: Arc<str>,
    library: Arc<str>,
}

type Runs = BTreeMap<String, (String, watch::Sender<bool>)>;

pub struct Desk {
    backend: Backend,
    log: RwLock<Vec<Entry>>,
    runs: std::sync::Mutex<Runs>,
}

impl Desk {
    pub fn new(backend: Backend) -> Self {
        Self {
            backend,
            log: RwLock::default(),
            runs: Default::default(),
        }
    }

    async fn fetch(
        &self,
        library: String,
        document: String,
        version: u32,
    ) -> Result<PolicyDocument, Failure> {
        let (tx, rx) = oneshot::channel();
        let source = self.backend.source.clone();
        std::thread::spawn(move || tx.send(source.read(&library, &document, version)));
        rx.await
            .unwrap_or(Err(PolicyError::ReadFailed))
            .map_err(Failure::Source)
    }
}

#[tauri::command(rename_all = "camelCase")]
pub async fn read_policy<R: Runtime>(
    webview: Webview<R>,
    desk: State<'_, Desk>,
    library: String,
    document: String,
    version: u32,
) -> Result<PolicyDocument, Failure> {
    let found = desk.fetch(library, document, version).await?;
    let entry = Entry {
        version,
        document: found.document.as_str().into(),
        library: found.library.as_str().into(),
    };
    desk.log.write().unwrap().insert(0, entry.clone());
    webview.app_handle().emit("policy-read", &entry).ok();
    Ok(found)
}

#[tauri::command]
pub async fn reading_history(desk: State<'_, Desk>) -> Result<Vec<Entry>, ()> {
    Ok(desk.log.read().unwrap().to_vec())
}

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "lowercase")]
pub struct Piece {
    r#type: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    text: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    version: Option<u32>,
}

fn piece(r#type: &'static str, text: Option<String>, version: Option<u32>) -> Piece {
    Piece {
        r#type,
        text,
        version,
    }
}

#[tauri::command]
pub async fn explain_policy<R: Runtime>(
    webview: Webview<R>,
    desk: State<'_, Desk>,
    run_id: String,
    library: String,
    document: String,
    version: u32,
    on_event: Channel<Piece>,
) -> Result<(), Failure> {
    let (tx, mut stop) = watch::channel(false);
    match desk.runs.lock().unwrap().entry(run_id.clone()) {
        std::collections::btree_map::Entry::Occupied(_) => return Err(Failure::Busy),
        std::collections::btree_map::Entry::Vacant(slot) => {
            slot.insert((webview.label().to_owned(), tx));
        }
    }
    let policy = match desk.fetch(library, document, version).await {
        Ok(policy) => policy,
        Err(error) => {
            desk.runs.lock().unwrap().remove(&run_id);
            return Err(error);
        }
    };
    let mut pieces = desk.backend.drafter.draft(&policy);
    let _ = on_event.send(piece("started", None, None));
    loop {
        tokio::select! {
            _ = stop.changed() => {
                drop(pieces);
                let _ = on_event.send(piece("stopped", None, None));
                return Ok(());
            }
            next = pieces.recv() => match next {
                Some(text) => { let _ = on_event.send(piece("delta", Some(text), None)); }
                None => break,
            }
        }
    }
    desk.runs.lock().unwrap().remove(&run_id);
    let _ = on_event.send(piece("done", None, Some(version)));
    Ok(())
}

#[tauri::command(async)]
pub fn stop_explaining(desk: State<'_, Desk>, run_id: String) -> bool {
    desk.runs.lock().unwrap().remove(&run_id).is_some()
}

pub fn window_closed<R: Runtime>(app: &tauri::AppHandle<R>, label: &str) {
    let desk = app.state::<Desk>();
    desk.runs
        .lock()
        .unwrap()
        .retain(|_, (owner, _)| owner != label);
}
