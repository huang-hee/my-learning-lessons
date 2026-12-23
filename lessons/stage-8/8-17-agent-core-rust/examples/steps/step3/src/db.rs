use std::{
    fs,
    io::ErrorKind,
    path::Path,
    sync::{Arc, Mutex, PoisonError},
    time::Duration,
};

use rusqlite::{Connection, OptionalExtension, Row, Transaction, TransactionBehavior, params};
use serde_json::{Value, json};
use tokio::sync::watch;

use crate::domain::{Event, Message, Note, Problem, Result, Run, Status, id, now, sha256};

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

    pub async fn write<T, F>(&self, op: F) -> Result<T>
    where
        T: Send + 'static,
        F: FnOnce(&Transaction<'_>) -> Result<T> + Send + 'static,
    {
        let conn = self.conn.clone();
        let changes = self.changes.clone();
        tokio::task::spawn_blocking(move || {
            let mut locked = conn.lock().unwrap_or_else(PoisonError::into_inner);
            let tx = locked
                .conn
                .transaction_with_behavior(TransactionBehavior::Immediate)?;
            let result = op(&tx)?;
            tx.commit()?;
            // 即使发起写入的 HTTP 请求已断开，提交后也要唤醒订阅者。
            changes.send_replace(());
            Ok(result)
        })
        .await
        .map_err(Problem::internal)?
    }
}

#[derive(Debug)]
pub struct CreateRun {
    pub owner: String,
    pub input: String,
    pub session_id: Option<String>,
    pub key: Option<String>,
}

pub fn create_run(tx: &Transaction<'_>, args: CreateRun) -> Result<(Run, bool)> {
    let request_hash = args
        .key
        .as_ref()
        .map(|_| serde_json::to_string(&(&args.input, &args.session_id)).map(|text| sha256(&text)))
        .transpose()?;

    if let Some(key) = &args.key {
        let previous: Option<(String, Option<String>)> = tx
            .query_row(
                "SELECT id, request_hash FROM runs WHERE owner = ?1 AND idempotency_key = ?2",
                params![args.owner, key],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .optional()?;
        if let Some((id, hash)) = previous {
            return if hash == request_hash {
                Ok((get_run(tx, &id)?, false))
            } else {
                Err(Problem::new("idempotency_conflict", "幂等键已用于其他请求"))
            };
        }
    }

    let session = if let Some(session) = args.session_id {
        require_session(tx, &session, &args.owner)?;
        let busy: bool = tx.query_row(
            "SELECT EXISTS(SELECT 1 FROM runs WHERE session_id = ?1
                AND status IN ('queued', 'running', 'waiting_approval'))",
            [&session],
            |row| row.get(0),
        )?;
        if busy {
            return Err(Problem::new("session_busy", "会话已有未结束的任务"));
        }
        session
    } else {
        let session = id("ses");
        tx.execute(
            "INSERT INTO sessions (id, owner) VALUES (?1, ?2)",
            params![session, args.owner],
        )?;
        session
    };

    let run_id = id("run");
    tx.execute(
        "INSERT INTO runs (id, owner, session_id, status, input, idempotency_key, request_hash, created_at, updated_at)
            VALUES (?1, ?2, ?3, 'queued', ?4, ?5, ?6, ?7, ?7)",
        params![run_id, args.owner, session, args.input, args.key, request_hash, now()],
    )?;
    let run = get_run(tx, &run_id)?;
    add_message(tx, &run, &id("msg"), "user", &run.input, None)?;
    Ok((run, true))
}

fn require_session(conn: &Connection, session_id: &str, owner: &str) -> Result<()> {
    let exists: bool = conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM sessions WHERE id = ?1 AND owner = ?2)",
        params![session_id, owner],
        |row| row.get(0),
    )?;
    exists.then_some(()).ok_or_else(Problem::not_found)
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

pub fn owned_run(conn: &Connection, run_id: &str, owner: &str) -> Result<Run> {
    conn.query_row(
        &format!("SELECT {RUN_FIELDS} FROM runs WHERE id = ?1 AND owner = ?2"),
        params![run_id, owner],
        run_row,
    )
    .optional()?
    .ok_or_else(Problem::not_found)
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

pub fn messages(conn: &Connection, session_id: &str, owner: &str) -> Result<Vec<Message>> {
    require_session(conn, session_id, owner)?;
    let mut statement = conn.prepare(
        "SELECT id, run_id, role, content, created_at, tool_call_id, tool_name
            FROM messages WHERE session_id = ?1 ORDER BY position",
    )?;
    Ok(statement
        .query_map([session_id], |row| {
            Ok(Message {
                id: row.get(0)?,
                run_id: row.get(1)?,
                role: row.get(2)?,
                content: row.get(3)?,
                created_at: row.get(4)?,
                tool_call_id: row.get(5)?,
                tool_name: row.get(6)?,
            })
        })?
        .collect::<rusqlite::Result<_>>()?)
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

pub fn events_after(conn: &Connection, run_id: &str, after: i64) -> Result<Vec<Event>> {
    let mut statement = conn.prepare(
        "SELECT seq, run_id, kind, at, data FROM events
            WHERE run_id = ?1 AND seq > ?2 ORDER BY seq LIMIT 128",
    )?;
    Ok(statement
        .query_map(params![run_id, after], |row| {
            Ok(Event {
                seq: row.get(0)?,
                run_id: row.get(1)?,
                kind: row.get(2)?,
                at: row.get(3)?,
                data: json_column(row, 4)?,
            })
        })?
        .collect::<rusqlite::Result<_>>()?)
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

pub fn start_run(tx: &Transaction<'_>, run_id: &str) -> Result<Vec<Value>> {
    let run = require_status(tx, run_id, Status::Queued)?;
    set_status(tx, run_id, Status::Running)?;
    append_event(tx, run_id, "run.started", json!({}))?;
    history(tx, &run)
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

pub fn next_step(tx: &Transaction<'_>, run_id: &str) -> Result<()> {
    let run = require_status(tx, run_id, Status::Running)?;
    if run.steps >= 8 {
        return Err(Problem::new("max_steps_exceeded", "任务超过 8 步"));
    }
    tx.execute(
        "UPDATE runs SET steps = steps + 1, updated_at = ?2 WHERE id = ?1",
        params![run_id, now()],
    )?;
    Ok(())
}

pub fn record_delta(
    tx: &Transaction<'_>,
    run_id: &str,
    message_id: &str,
    delta: &str,
) -> Result<()> {
    require_status(tx, run_id, Status::Running)?;
    append_event(
        tx,
        run_id,
        "message.delta",
        json!({"message_id": message_id, "delta": delta}),
    )
}

pub fn record_reply(
    tx: &Transaction<'_>,
    run: &Run,
    message_id: &str,
    content: &str,
) -> Result<()> {
    if !content.is_empty() {
        add_message(tx, run, message_id, "assistant", content, None)?;
        append_event(
            tx,
            &run.id,
            "message.completed",
            json!({"message_id": message_id, "content": content}),
        )?;
    }
    Ok(())
}

pub enum Outcome {
    Completed { output: String, truncated: bool },
    Failed(Problem),
    Cancelled,
}

pub fn finish(tx: &Transaction<'_>, run: Run, outcome: Outcome) -> Result<Run> {
    if run.status.is_terminal() {
        return Ok(run);
    }
    let (status, output, error, kind, event_data) = match outcome {
        Outcome::Completed { output, truncated } => {
            let mut data = json!({"output": output});
            if truncated {
                data["truncated"] = json!(true);
            }
            (Status::Completed, Some(output), None, "run.completed", data)
        }
        Outcome::Failed(error) => (
            Status::Failed,
            None,
            Some(serde_json::to_string(&error)?),
            "run.failed",
            json!({"error": error}),
        ),
        Outcome::Cancelled => (Status::Cancelled, None, None, "run.cancelled", json!({})),
    };
    tx.execute(
        "UPDATE runs SET status = ?2, output = ?3, error = ?4, ended_at = ?5 WHERE id = ?1",
        params![run.id, status.as_str(), output, error, now()],
    )?;
    tx.execute(
        "UPDATE tool_calls SET status = 'abandoned'
            WHERE run_id = ?1 AND status IN ('requested', 'waiting_approval', 'decided')",
        [&run.id],
    )?;
    append_event(tx, &run.id, kind, event_data)?;
    get_run(tx, &run.id)
}

pub fn recover(tx: &Transaction<'_>) -> Result<()> {
    let mut statement = tx
        .prepare("SELECT id FROM runs WHERE status IN ('queued', 'running', 'waiting_approval')")?;
    let unfinished = statement
        .query_map([], |row| row.get::<_, String>(0))?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    for run_id in unfinished {
        finish(
            tx,
            get_run(tx, &run_id)?,
            Outcome::Failed(Problem::new(
                "server_restarted",
                "服务重启，未结束的任务已中止",
            )),
        )?;
    }
    Ok(())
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
