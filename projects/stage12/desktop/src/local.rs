use std::{path::Path, time::Duration};

use rusqlite::{Connection, OptionalExtension, TransactionBehavior, params};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

const MAX_VERSION: u64 = 9_007_199_254_740_991;

#[derive(Debug, Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum Action {
    Read {
        workspace_id: String,
        event_id: String,
    },
    Refresh {
        workspace_id: String,
        event_id: String,
        version: u64,
        text: String,
    },
    Save {
        workspace_id: String,
        event_id: String,
        text: String,
    },
    Ack {
        workspace_id: String,
        event_id: String,
        key: String,
        version: u64,
        text: String,
    },
    Conflict {
        workspace_id: String,
        event_id: String,
        key: String,
        version: u64,
        text: String,
    },
    Accept {
        workspace_id: String,
        event_id: String,
    },
    Merge {
        workspace_id: String,
        event_id: String,
        text: String,
    },
    Export {
        workspace_id: String,
        event_id: String,
    },
}

impl Action {
    fn scope(&self) -> (&str, &str) {
        match self {
            Self::Read {
                workspace_id,
                event_id,
            }
            | Self::Refresh {
                workspace_id,
                event_id,
                ..
            }
            | Self::Save {
                workspace_id,
                event_id,
                ..
            }
            | Self::Ack {
                workspace_id,
                event_id,
                ..
            }
            | Self::Conflict {
                workspace_id,
                event_id,
                ..
            }
            | Self::Accept {
                workspace_id,
                event_id,
            }
            | Self::Merge {
                workspace_id,
                event_id,
                ..
            }
            | Self::Export {
                workspace_id,
                event_id,
            } => (workspace_id, event_id),
        }
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Pending {
    pub key: String,
    pub base_version: u64,
    pub text: String,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Snapshot {
    pub version: u64,
    pub text: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct LocalExpectation {
    version: u64,
    text: String,
    pending_key: Option<String>,
    conflict: Option<Snapshot>,
}

impl LocalExpectation {
    fn matches(&self, state: &LocalState) -> bool {
        self.version == state.version
            && self.text == state.text
            && self.pending_key.as_deref() == state.pending.as_ref().map(|note| note.key.as_str())
            && self.conflict == state.conflict
    }
}

impl From<&LocalState> for LocalExpectation {
    fn from(state: &LocalState) -> Self {
        Self {
            version: state.version,
            text: state.text.clone(),
            pending_key: state.pending.as_ref().map(|note| note.key.clone()),
            conflict: state.conflict.clone(),
        }
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalState {
    pub workspace_id: String,
    pub event_id: String,
    pub device_id: String,
    pub version: u64,
    pub text: String,
    pub pending: Option<Pending>,
    pub conflict: Option<Snapshot>,
}

fn new_id() -> String {
    Uuid::new_v4().to_string()
}

pub(crate) fn valid_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 128
        && id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || b"-_".contains(&byte))
}

pub(crate) fn validate_text(text: &str) -> Result<(), &'static str> {
    let empty = text
        .trim_matches(|ch: char| ch == '\u{feff}' || (ch.is_whitespace() && ch != '\u{85}'))
        .is_empty();
    if empty || text.chars().count() > 500 {
        return Err("核对备注需填写 1 到 500 个字符，且不能全是空白。");
    }
    Ok(())
}

pub(crate) fn validate_version(version: u64) -> Result<(), &'static str> {
    if version > MAX_VERSION {
        return Err("备注版本超出范围。");
    }
    Ok(())
}

fn validate_snapshot(version: u64, text: &str) -> Result<(), &'static str> {
    validate_version(version)?;
    if version == 0 && text.is_empty() {
        return Ok(());
    }
    if version == 0 {
        return Err("初始版本必须为空。");
    }
    validate_text(text)
}

impl LocalState {
    fn adopt(&mut self, snapshot: Snapshot) {
        self.version = snapshot.version;
        self.text = snapshot.text;
    }

    fn queue(&mut self, text: String) -> Result<(), &'static str> {
        validate_text(&text)?;
        validate_version(self.version + 1)?;
        self.pending = Some(Pending {
            key: new_id(),
            base_version: self.version,
            text,
        });
        Ok(())
    }

    fn apply(&mut self, action: Action) -> Result<(), &'static str> {
        match action {
            Action::Refresh { version, text, .. } => {
                validate_snapshot(version, &text)?;
                if self.pending.is_none() && version >= self.version {
                    self.adopt(Snapshot { version, text });
                }
            }
            Action::Save { text, .. } => {
                if self.pending.is_some() {
                    return Err("先同步当前草稿或处理冲突。");
                }
                self.queue(text)?;
            }
            Action::Ack {
                key, version, text, ..
            } => {
                // 已展示的冲突须由用户选择如何处理。
                if self.conflict.is_some() {
                    return Ok(());
                }
                let Some(pending) = self.pending.as_ref().filter(|pending| pending.key == key)
                else {
                    return Ok(());
                };
                if version != pending.base_version + 1 || text != pending.text {
                    return Err("同步结果与待同步草稿不一致。");
                }
                self.adopt(Snapshot { version, text });
                self.pending = None;
            }
            Action::Conflict {
                key, version, text, ..
            } => {
                let Some(pending) = self.pending.as_ref().filter(|pending| pending.key == key)
                else {
                    return Ok(());
                };
                validate_snapshot(version, &text)?;
                if version <= pending.base_version {
                    return Err("云端版本未更新，无法比较冲突。");
                }
                if self
                    .conflict
                    .as_ref()
                    .is_none_or(|remote| version >= remote.version)
                {
                    self.conflict = Some(Snapshot { version, text });
                }
            }
            Action::Accept { .. } => {
                let remote = self.conflict.take().ok_or("没有待处理的云端版本。")?;
                self.adopt(remote);
                self.pending = None;
            }
            Action::Merge { text, .. } => {
                let remote = self.conflict.take().ok_or("没有待处理的云端版本。")?;
                self.adopt(remote);
                self.queue(text)?;
            }
            Action::Read { .. } => {}
            Action::Export { .. } => return Err("仅桌面窗口可以导出核对记录。"),
        }
        Ok(())
    }
}

pub struct Store {
    connection: Connection,
    device_id: String,
}

impl Store {
    pub fn open(path: &Path) -> Result<Self, &'static str> {
        let connection = Connection::open(path).map_err(storage_error)?;
        connection
            .busy_timeout(Duration::from_secs(5))
            .map_err(storage_error)?;
        connection
            .execute_batch(
                "CREATE TABLE IF NOT EXISTS desktop_device (
                 singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
                 device_id TEXT NOT NULL
             );
             CREATE TABLE IF NOT EXISTS desktop_note (
                 workspace_id TEXT NOT NULL,
                 event_id TEXT NOT NULL,
                 version INTEGER NOT NULL,
                 text TEXT NOT NULL,
                 pending_key TEXT,
                 pending_text TEXT,
                 conflict_version INTEGER,
                 conflict_text TEXT,
                 PRIMARY KEY (workspace_id, event_id),
                 CHECK ((pending_key IS NULL) = (pending_text IS NULL)),
                 CHECK ((conflict_version IS NULL) = (conflict_text IS NULL)),
                 CHECK (conflict_version IS NULL OR
                     (conflict_version > version AND pending_key IS NOT NULL))
             );",
            )
            .map_err(storage_error)?;
        connection
            .execute(
                "INSERT OR IGNORE INTO desktop_device (singleton, device_id) VALUES (1, ?1)",
                [new_id()],
            )
            .map_err(storage_error)?;
        let device_id = connection
            .query_row(
                "SELECT device_id FROM desktop_device WHERE singleton = 1",
                [],
                |row| row.get(0),
            )
            .map_err(storage_error)?;
        Ok(Self {
            connection,
            device_id,
        })
    }

    pub fn apply(&mut self, action: Action) -> Result<LocalState, &'static str> {
        self.apply_with_expectation(action, None)
    }

    pub fn apply_guarded(
        &mut self,
        action: Action,
        expected: Option<LocalExpectation>,
    ) -> Result<LocalState, &'static str> {
        if matches!(
            action,
            Action::Save { .. } | Action::Accept { .. } | Action::Merge { .. }
        ) && expected.is_none()
        {
            return Err("draft_expectation_required");
        }
        self.apply_with_expectation(action, expected)
    }

    fn apply_with_expectation(
        &mut self,
        action: Action,
        expected: Option<LocalExpectation>,
    ) -> Result<LocalState, &'static str> {
        let (workspace_id, event_id) = action.scope();
        if !valid_id(workspace_id) || !valid_id(event_id) {
            return Err("工作区或回执编号无效。");
        }

        if matches!(action, Action::Read { .. }) {
            return read(&self.connection, &self.device_id, workspace_id, event_id)
                .map_err(storage_error);
        }
        if matches!(action, Action::Export { .. }) {
            return Err("仅桌面窗口可以导出核对记录。");
        }

        // 串行化读取、状态转换和写入，避免另一个进程覆盖在途操作。
        let transaction = self
            .connection
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(storage_error)?;
        let mut state =
            read(&transaction, &self.device_id, workspace_id, event_id).map_err(storage_error)?;
        if expected.is_some_and(|expected| !expected.matches(&state)) {
            return Err("draft_changed");
        }
        state.apply(action)?;
        transaction
            .execute(
                "INSERT INTO desktop_note VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
             ON CONFLICT (workspace_id, event_id) DO UPDATE SET
               version = excluded.version,
               text = excluded.text,
               pending_key = excluded.pending_key,
               pending_text = excluded.pending_text,
               conflict_version = excluded.conflict_version,
               conflict_text = excluded.conflict_text",
                params![
                    state.workspace_id,
                    state.event_id,
                    state.version,
                    state.text,
                    state.pending.as_ref().map(|pending| &pending.key),
                    state.pending.as_ref().map(|pending| &pending.text),
                    state.conflict.as_ref().map(|conflict| conflict.version),
                    state.conflict.as_ref().map(|conflict| &conflict.text),
                ],
            )
            .map_err(storage_error)?;
        transaction.commit().map_err(storage_error)?;
        Ok(state)
    }
}

fn read(
    connection: &Connection,
    device_id: &str,
    workspace_id: &str,
    event_id: &str,
) -> rusqlite::Result<LocalState> {
    let mut state = LocalState {
        workspace_id: workspace_id.into(),
        event_id: event_id.into(),
        device_id: device_id.into(),
        version: 0,
        text: String::new(),
        pending: None,
        conflict: None,
    };
    connection
        .query_row(
            "SELECT version, text, pending_key, pending_text, conflict_version, conflict_text
         FROM desktop_note WHERE workspace_id = ?1 AND event_id = ?2",
            [workspace_id, event_id],
            |row| {
                state.version = row.get(0)?;
                state.text = row.get(1)?;
                state.pending = row
                    .get::<_, Option<String>>(2)?
                    .zip(row.get::<_, Option<String>>(3)?)
                    .map(|(key, text)| Pending {
                        key,
                        base_version: state.version,
                        text,
                    });
                state.conflict = row
                    .get::<_, Option<u64>>(4)?
                    .zip(row.get::<_, Option<String>>(5)?)
                    .map(|(version, text)| Snapshot { version, text });
                Ok(())
            },
        )
        .optional()?;
    Ok(state)
}

fn storage_error(_: rusqlite::Error) -> &'static str {
    "无法访问桌面核对数据库。"
}
