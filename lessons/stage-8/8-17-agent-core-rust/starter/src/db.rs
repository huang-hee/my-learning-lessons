use std::{
    fs,
    io::ErrorKind,
    path::Path,
    sync::{Arc, Mutex, PoisonError},
    time::Duration,
};

use rusqlite::{Connection, OptionalExtension, Row, Transaction, params};
use serde_json::{Value, json};
use tokio::sync::watch;

use crate::domain::{Event, Message, Note, Problem, Result, Run, Status, now};

#[derive(Clone)]
pub struct Database {
    conn: Arc<Mutex<LockedConnection>>,
    changes: watch::Sender<()>,
}

const APPLICATION_ID: i64 = 0x4143_5253; // ACRS

struct LockedConnection {
    conn: Connection,
    _lock: Connection,
}

impl Database {
    pub fn open(path: &Path) -> std::result::Result<Self, Box<dyn std::error::Error>> {
        if let Some(parent) = path.parent().filter(|path| !path.as_os_str().is_empty()) {
            fs::create_dir_all(parent)?;
        }
        // 按数据文件的真实路径找锁文件，让符号链接和原路径共用同一把锁。
        let path = match fs::symlink_metadata(path) {
            // 悬空的符号链接在这里返回错误，避免先按别名加锁、再创建链接目标。
            Ok(_) => path.canonicalize()?,
            Err(error) if error.kind() == ErrorKind::NotFound => {
                let parent = path
                    .parent()
                    .filter(|part| !part.as_os_str().is_empty())
                    .unwrap_or_else(|| Path::new("."));
                parent
                    .canonicalize()?
                    .join(path.file_name().ok_or("DB_PATH 缺少文件名")?)
            }
            Err(error) => return Err(error.into()),
        };
        let mut lock_path = path.as_os_str().to_os_string();
        lock_path.push(".lock");
        // 保持侧库的排他事务打开。Node 和 Python 服务也使用这一锁协议，
        // 进程退出时操作系统负责释放锁，主库仍可被 SQLite 工具读取。
        let lock = Connection::open(lock_path)?;
        lock.busy_timeout(Duration::from_millis(500))?;
        lock.execute_batch(
            "PRAGMA journal_mode = MEMORY; BEGIN EXCLUSIVE; PRAGMA user_version = 1;",
        )
        .map_err(|error| format!("无法独占数据库，可能已被另一实例使用：{error}"))?;

        let mut conn = Connection::open(path)?;
        conn.execute_batch("PRAGMA foreign_keys = ON;")?;
        let tx = conn.transaction()?;
        let version: i64 = tx.query_row("PRAGMA user_version", [], |row| row.get(0))?;
        let application: i64 = tx.query_row("PRAGMA application_id", [], |row| row.get(0))?;
        match (application, version) {
            (0, 0) => {
                tx.execute_batch(include_str!("schema.sql"))?;
                tx.pragma_update(None, "application_id", APPLICATION_ID)?;
                tx.pragma_update(None, "user_version", 2)?;
            }
            (APPLICATION_ID, 1) => {
                tx.execute_batch("CREATE INDEX notes_owner ON notes(owner);")?;
                tx.pragma_update(None, "user_version", 2)?;
            }
            (APPLICATION_ID, 2) => {}
            (APPLICATION_ID, other) => return Err(format!("不支持的数据库版本：{other}").into()),
            _ => return Err("DB_PATH 指向其他服务的数据文件".into()),
        }
        tx.commit()?;
        conn.execute_batch("PRAGMA journal_mode = WAL;")?;

        let (changes, _) = watch::channel(());
        Ok(Self {
            conn: Arc::new(Mutex::new(LockedConnection { conn, _lock: lock })),
            changes,
        })
    }

    pub fn subscribe(&self) -> watch::Receiver<()> {
        self.changes.subscribe()
    }

    pub async fn read<T, F>(&self, op: F) -> Result<T>
    where
        T: Send + 'static,
        F: FnOnce(&Connection) -> Result<T> + Send + 'static,
    {
        let conn = self.conn.clone();
        tokio::task::spawn_blocking(move || {
            // 某次操作 panic 会让锁中毒，但它的事务在回退时已经回滚，连接仍然可用。
            // 不忽略中毒的话，之后所有请求都会失败，直到重启。
            let locked = conn.lock().unwrap_or_else(PoisonError::into_inner);
            op(&locked.conn)
        })
        .await
        .map_err(Problem::internal)?
    }

    pub async fn write<T, F>(&self, _op: F) -> Result<T>
    where
        T: Send + 'static,
        F: FnOnce(&Transaction<'_>) -> Result<T> + Send + 'static,
    {
        Err(Problem::unfinished("课文第 1 步：实现 Database::write"))
    }
}

#[derive(Debug)]
pub struct CreateRun {
    pub owner: String,
    pub input: String,
    pub session_id: Option<String>,
    pub key: Option<String>,
}

pub fn create_run(_tx: &Transaction<'_>, _args: CreateRun) -> Result<(Run, bool)> {
    Err(Problem::unfinished("课文第 1 步：实现 create_run"))
}

fn require_session(_conn: &Connection, _session_id: &str, _owner: &str) -> Result<()> {
    Err(Problem::unfinished("课文第 1 步：实现 require_session"))
}

const RUN_FIELDS: &str = "id, session_id, status, input, output, error, last_seq, steps, created_at, updated_at, ended_at";

pub fn get_run(conn: &Connection, run_id: &str) -> Result<Run> {
    conn.query_row(
        &format!("SELECT {RUN_FIELDS} FROM runs WHERE id = ?1"),
        [run_id],
        run_row,
    )
    .optional()?
    .ok_or_else(Problem::not_found)
}

pub fn owned_run(_conn: &Connection, _run_id: &str, _owner: &str) -> Result<Run> {
    Err(Problem::unfinished("课文第 1 步：实现 owned_run"))
}

fn run_row(row: &Row<'_>) -> rusqlite::Result<Run> {
    Ok(Run {
        id: row.get(0)?,
        session_id: row.get(1)?,
        status: row.get(2)?,
        input: row.get(3)?,
        output: row.get(4)?,
        error: optional_json(row, 5)?,
        last_seq: row.get(6)?,
        steps: row.get(7)?,
        created_at: row.get(8)?,
        updated_at: row.get(9)?,
        ended_at: row.get(10)?,
    })
}

fn json_column<T: serde::de::DeserializeOwned>(
    row: &Row<'_>,
    column: usize,
) -> rusqlite::Result<T> {
    let text = row.get_ref(column)?.as_str()?;
    serde_json::from_str(text).map_err(|error| {
        rusqlite::Error::FromSqlConversionFailure(
            column,
            rusqlite::types::Type::Text,
            Box::new(error),
        )
    })
}

fn optional_json<T: serde::de::DeserializeOwned>(
    row: &Row<'_>,
    column: usize,
) -> rusqlite::Result<Option<T>> {
    if matches!(row.get_ref(column)?, rusqlite::types::ValueRef::Null) {
        return Ok(None);
    }
    json_column(row, column).map(Some)
}

pub fn messages(_conn: &Connection, _session_id: &str, _owner: &str) -> Result<Vec<Message>> {
    Err(Problem::unfinished("课文第 1 步：实现 messages"))
}

const NOTE_FIELDS: &str = "id, run_id, title, content, created_at";

pub fn note(conn: &Connection, note_id: &str, owner: &str) -> Result<Note> {
    conn.query_row(
        &format!("SELECT {NOTE_FIELDS} FROM notes WHERE id = ?1 AND owner = ?2"),
        params![note_id, owner],
        note_row,
    )
    .optional()?
    .ok_or_else(Problem::not_found)
}

/// 某个调用方的笔记，按写入顺序。rowid 随写入递增（笔记只增不删），
/// 不按 created_at 排序：同一毫秒写入的几条分不出先后。
pub fn notes(
    conn: &Connection,
    owner: &str,
    after: Option<&str>,
    limit: usize,
) -> Result<Vec<Note>> {
    let mut statement = conn.prepare(&format!(
        "SELECT {NOTE_FIELDS} FROM notes
            WHERE owner = ?1 AND rowid > COALESCE((SELECT rowid FROM notes WHERE id = ?2), 0)
            ORDER BY rowid LIMIT ?3"
    ))?;
    Ok(statement
        .query_map(params![owner, after, limit as i64], note_row)?
        .collect::<rusqlite::Result<_>>()?)
}

fn note_row(row: &Row<'_>) -> rusqlite::Result<Note> {
    Ok(Note {
        id: row.get(0)?,
        run_id: row.get(1)?,
        title: row.get(2)?,
        content: row.get(3)?,
        created_at: row.get(4)?,
    })
}

pub fn history(conn: &Connection, run: &Run) -> Result<Vec<Value>> {
    let mut statement = conn.prepare(
        "SELECT role, content FROM messages
            WHERE session_id = ?1 AND role IN ('user', 'assistant') ORDER BY position",
    )?;
    Ok(statement
        .query_map([&run.session_id], |row| {
            Ok(json!({"role": row.get::<_, String>(0)?, "content": row.get::<_, String>(1)?}))
        })?
        .collect::<rusqlite::Result<_>>()?)
}

pub fn add_message(
    tx: &Transaction<'_>,
    run: &Run,
    message_id: &str,
    role: &str,
    content: &str,
    tool: Option<(&str, &str)>,
) -> Result<()> {
    let (tool_id, tool_name) = tool.unzip();
    tx.execute(
        "INSERT INTO messages (id, session_id, run_id, role, content, created_at, tool_call_id, tool_name)
            VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
        params![message_id, run.session_id, run.id, role, content, now(), tool_id, tool_name],
    )?;
    Ok(())
}

pub fn events_after(_conn: &Connection, _run_id: &str, _after: i64) -> Result<Vec<Event>> {
    Err(Problem::unfinished("课文第 2 步：实现 events_after"))
}

// 调用方先在同一事务内判断是否能写入及是否需要改变状态。
pub fn append_event(tx: &Transaction<'_>, run_id: &str, kind: &str, data: Value) -> Result<()> {
    let at = now();
    let seq: i64 = tx.query_row(
        "UPDATE runs SET last_seq = last_seq + 1, updated_at = ?2 WHERE id = ?1 RETURNING last_seq",
        params![run_id, at],
        |row| row.get(0),
    )?;
    tx.execute(
        "INSERT INTO events (run_id, seq, kind, at, data) VALUES (?1, ?2, ?3, ?4, ?5)",
        params![run_id, seq, kind, at, data.to_string()],
    )?;
    Ok(())
}

pub fn start_run(_tx: &Transaction<'_>, _run_id: &str) -> Result<Vec<Value>> {
    Err(Problem::unfinished("课文第 3 步：实现 start_run"))
}

pub fn require_status(conn: &Connection, run_id: &str, status: Status) -> Result<Run> {
    let run = get_run(conn, run_id)?;
    if run.status != status {
        return Err(Problem::new("run_inactive", "任务已离开所需状态"));
    }
    Ok(run)
}

fn set_status(tx: &Transaction<'_>, run_id: &str, status: Status) -> Result<()> {
    tx.execute(
        "UPDATE runs SET status = ?2 WHERE id = ?1",
        params![run_id, status.as_str()],
    )?;
    Ok(())
}

pub fn next_step(_tx: &Transaction<'_>, _run_id: &str) -> Result<()> {
    Err(Problem::unfinished("课文第 3 步：实现 next_step"))
}

pub fn record_delta(
    _tx: &Transaction<'_>,
    _run_id: &str,
    _message_id: &str,
    _delta: &str,
) -> Result<()> {
    Err(Problem::unfinished("课文第 3 步：实现 record_delta"))
}

pub fn record_reply(
    _tx: &Transaction<'_>,
    _run: &Run,
    _message_id: &str,
    _content: &str,
) -> Result<()> {
    Err(Problem::unfinished("课文第 3 步：实现 record_reply"))
}

pub enum Outcome {
    Completed { output: String, truncated: bool },
    Failed(Problem),
    Cancelled,
}

pub fn finish(_tx: &Transaction<'_>, _run: Run, _outcome: Outcome) -> Result<Run> {
    Err(Problem::unfinished("课文第 3 步：实现 finish"))
}

pub fn recover(_tx: &Transaction<'_>) -> Result<()> {
    Err(Problem::unfinished("课文第 3 步：实现 recover"))
}

pub struct Call {
    pub name: String,
    pub arguments: String,
    pub status: String,
    pub decision: Option<String>,
}

pub fn get_call(conn: &Connection, run_id: &str, call_id: &str) -> Result<Call> {
    conn.query_row(
        "SELECT name, arguments, status, decision FROM tool_calls WHERE id = ?1 AND run_id = ?2",
        params![call_id, run_id],
        |row| {
            Ok(Call {
                name: row.get(0)?,
                arguments: row.get(1)?,
                status: row.get(2)?,
                decision: row.get(3)?,
            })
        },
    )
    .optional()?
    .ok_or_else(Problem::not_found)
}

pub fn request_tool(
    _tx: &Transaction<'_>,
    _run_id: &str,
    _call_id: &str,
    _name: &str,
    _raw: &str,
    _arguments: Option<&Value>,
) -> Result<()> {
    Err(Problem::unfinished("课文第 4 步：实现 request_tool"))
}

pub fn await_approval(
    _tx: &Transaction<'_>,
    _run_id: &str,
    _call_id: &str,
    _name: &str,
    _arguments: &Value,
) -> Result<()> {
    Err(Problem::unfinished("课文第 4 步：实现 await_approval"))
}

pub fn apply_decision(
    _tx: &Transaction<'_>,
    _run_id: &str,
    _call_id: &str,
    _owner: &str,
    _decision: &str,
    _arguments: Option<Value>,
) -> Result<Run> {
    Err(Problem::unfinished("课文第 4 步：实现 apply_decision"))
}

pub fn settle_tool(
    _tx: &Transaction<'_>,
    _run_id: &str,
    _call_id: &str,
    _name: &str,
    _outcome: Result<crate::tools::ToolOutput>,
) -> Result<String> {
    Err(Problem::unfinished("课文第 4 步：实现 settle_tool"))
}
