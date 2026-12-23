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
    tx: &Transaction<'_>,
    run_id: &str,
    call_id: &str,
    name: &str,
    raw: &str,
    arguments: Option<&Value>,
) -> Result<()> {
    require_status(tx, run_id, Status::Running)?;
    tx.execute(
        "INSERT INTO tool_calls (id, run_id, name, arguments, status)
            VALUES (?1, ?2, ?3, ?4, 'requested')",
        params![call_id, run_id, name, raw],
    )?;
    let mut data = json!({"call_id": call_id, "name": name, "arguments": arguments});
    if arguments.is_none() {
        data["raw_arguments"] = json!(raw);
    }
    append_event(tx, run_id, "tool.requested", data)
}

pub fn await_approval(
    tx: &Transaction<'_>,
    run_id: &str,
    call_id: &str,
    name: &str,
    arguments: &Value,
) -> Result<()> {
    require_status(tx, run_id, Status::Running)?;
    tx.execute(
        "UPDATE tool_calls SET status = 'waiting_approval' WHERE id = ?1",
        [call_id],
    )?;
    set_status(tx, run_id, Status::WaitingApproval)?;
    append_event(
        tx,
        run_id,
        "tool.approval_required",
        json!({"call_id": call_id, "name": name, "arguments": arguments}),
    )
}

pub fn apply_decision(
    tx: &Transaction<'_>,
    run_id: &str,
    call_id: &str,
    owner: &str,
    decision: &str,
    arguments: Option<Value>,
) -> Result<Run> {
    use crate::tools::Tool;

    let run = owned_run(tx, run_id, owner)?;
    let call = get_call(tx, run_id, call_id)?;
    if let Some(previous) = call.decision {
        return if previous == decision {
            Ok(run)
        } else {
            Err(Problem::new("approval_conflict", "工具调用已有不同的决定"))
        };
    }
    if run.status != Status::WaitingApproval || call.status != "waiting_approval" {
        return Err(Problem::new(
            "run_not_waiting_approval",
            "任务未在等待此工具确认",
        ));
    }

    let arguments = if let Some(arguments) = arguments {
        let tool = Tool::named(&call.name).ok_or_else(|| Problem::internal("未知的已登记工具"))?;
        let object = arguments
            .as_object()
            .ok_or_else(|| Problem::internal("无效的确认参数类型"))?;
        let fields = tool.validate(object);
        if !fields.is_empty() {
            return Err(Problem::new("invalid_tool_arguments", "工具参数不合法")
                .with_details(json!({"fields": fields})));
        }
        arguments
    } else {
        serde_json::from_str(&call.arguments)?
    };
    tx.execute(
        "UPDATE tool_calls SET status = 'decided', decision = ?2, arguments = ?3 WHERE id = ?1",
        params![call_id, decision, arguments.to_string()],
    )?;
    set_status(tx, run_id, Status::Running)?;
    append_event(
        tx,
        run_id,
        "tool.approval_resolved",
        json!({"call_id": call_id, "decision": decision, "arguments": arguments}),
    )?;
    get_run(tx, run_id)
}

pub fn settle_tool(
    tx: &Transaction<'_>,
    run_id: &str,
    call_id: &str,
    name: &str,
    outcome: Result<crate::tools::ToolOutput>,
) -> Result<String> {
    use crate::tools::ToolOutput;

    let run = require_status(tx, run_id, Status::Running)?;
    let (kind, key, data, run_error) = match outcome {
        Ok(ToolOutput::Value(value)) => ("tool.completed", "result", value, None),
        Ok(ToolOutput::Note { title, content }) => {
            let note_id = id("note");
            tx.execute(
                "INSERT INTO notes (id, run_id, owner, title, content, created_at)
                    SELECT ?1, id, owner, ?2, ?3, ?4 FROM runs WHERE id = ?5",
                params![note_id, title, content, now(), run_id],
            )?;
            (
                "tool.completed",
                "result",
                json!({"note_id": note_id}),
                None,
            )
        }
        Err(error) => {
            let stop = (error.code == "tool_timeout").then(|| error.clone());
            ("tool.failed", "error", serde_json::to_value(error)?, stop)
        }
    };
    let mut event = json!({"call_id": call_id});
    event[key] = data.clone();
    let content = if key == "result" {
        data
    } else {
        json!({"error": data})
    }
    .to_string();

    tx.execute(
        "UPDATE tool_calls SET status = 'finished' WHERE id = ?1",
        [call_id],
    )?;
    add_message(
        tx,
        &run,
        &id("msg"),
        "tool",
        &content,
        Some((call_id, name)),
    )?;
    append_event(tx, run_id, kind, event)?;
    if let Some(error) = run_error {
        finish(tx, run, Outcome::Failed(error))?;
    }
    Ok(content)
}

#[cfg(test)]
mod tests {
    use std::path::PathBuf;

    use super::*;
    use crate::tools::ToolOutput;

    struct TempDir(PathBuf);

    impl TempDir {
        fn new() -> Self {
            let path = std::env::temp_dir().join(id("agent-core-rust-test"));
            fs::create_dir(&path).unwrap();
            Self(path)
        }
    }

    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    /// 发起一个任务，走到 save_note 等待确认的那一步。
    fn waiting_run(tx: &Transaction<'_>) -> Result<Run> {
        let args = CreateRun {
            owner: "owner".into(),
            input: "保存".into(),
            session_id: None,
            key: None,
        };
        let (run, _) = create_run(tx, args)?;
        start_run(tx, &run.id)?;
        let arguments = json!({"title": "标题", "content": "正文"});
        let raw = arguments.to_string();
        request_tool(tx, &run.id, "call_1", "save_note", &raw, Some(&arguments))?;
        await_approval(tx, &run.id, "call_1", "save_note", &arguments)?;
        get_run(tx, &run.id)
    }

    fn note_output() -> Result<ToolOutput> {
        Ok(ToolOutput::Note {
            title: "标题".into(),
            content: "正文".into(),
        })
    }

    #[tokio::test]
    async fn approved_note_is_saved_with_its_event_and_message() {
        let dir = TempDir::new();
        let db = Database::open(&dir.0.join("a.db")).unwrap();
        db.write(|tx| {
            let run = waiting_run(tx)?;
            apply_decision(tx, &run.id, "call_1", "owner", "approve", None)?;
            let content = settle_tool(tx, &run.id, "call_1", "save_note", note_output())?;

            let saved = notes(tx, "owner", None, 10)?;
            assert_eq!(saved.len(), 1);
            assert_eq!((&*saved[0].title, &*saved[0].content), ("标题", "正文"));
            assert_eq!(content, json!({"note_id": saved[0].id}).to_string());
            assert_eq!(
                events_after(tx, &run.id, 0)?.last().unwrap().kind,
                "tool.completed"
            );
            assert_eq!(messages(tx, &run.session_id, "owner")?[1].content, content);
            assert!(note(tx, &saved[0].id, "other").is_err());
            Ok(())
        })
        .await
        .unwrap();
    }

    #[tokio::test]
    async fn cancelled_run_saves_neither_note_nor_event() {
        let dir = TempDir::new();
        let db = Database::open(&dir.0.join("a.db")).unwrap();
        let run = db
            .write(|tx| {
                let run = waiting_run(tx)?;
                let run = apply_decision(tx, &run.id, "call_1", "owner", "approve", None)?;
                finish(tx, run, Outcome::Cancelled)
            })
            .await
            .unwrap();
        let id = run.id.clone();
        let settled = db
            .write(move |tx| settle_tool(tx, &id, "call_1", "save_note", note_output()))
            .await;
        assert_eq!(settled.unwrap_err().code, "run_inactive");
        db.read(move |conn| {
            assert!(notes(conn, "owner", None, 10)?.is_empty());
            assert_eq!(get_run(conn, &run.id)?.last_seq, run.last_seq);
            Ok(())
        })
        .await
        .unwrap();
    }

    #[tokio::test]
    async fn recovery_only_touches_unfinished_runs() {
        let dir = TempDir::new();
        let path = dir.0.join("a.db");
        let db = Database::open(&path).unwrap();
        let (done, unfinished) = db
            .write(|tx| {
                let done = waiting_run(tx)?;
                let done = finish(tx, done, Outcome::Cancelled)?;
                let args = CreateRun {
                    owner: "owner".into(),
                    input: "没做完".into(),
                    session_id: None,
                    key: None,
                };
                Ok((done, create_run(tx, args)?.0))
            })
            .await
            .unwrap();
        drop(db);

        let db = Database::open(&path).unwrap();
        db.write(recover).await.unwrap();
        db.read(move |conn| {
            let same = get_run(conn, &done.id)?;
            assert_eq!(
                (same.status, same.last_seq),
                (Status::Cancelled, done.last_seq)
            );
            let failed = get_run(conn, &unfinished.id)?;
            assert_eq!(failed.status, Status::Failed);
            assert_eq!(failed.error.unwrap().code, "server_restarted");
            Ok(())
        })
        .await
        .unwrap();
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn symlink_shares_the_lock_with_its_target() {
        let dir = TempDir::new();
        let path = dir.0.join("real.db");
        let link = dir.0.join("link.db");
        let db = Database::open(&path).unwrap();
        std::os::unix::fs::symlink(&path, &link).unwrap();
        assert!(Database::open(&link).is_err());
        drop(db);
        assert!(Database::open(&link).is_ok());

        let dangling = dir.0.join("dangling.db");
        std::os::unix::fs::symlink(dir.0.join("missing.db"), &dangling).unwrap();
        assert!(Database::open(&dangling).is_err());
    }

    #[tokio::test]
    async fn a_panicking_operation_rolls_back_and_later_ones_still_work() {
        let dir = TempDir::new();
        let db = Database::open(&dir.0.join("a.db")).unwrap();
        let outcome: Result<()> = db
            .write(|tx| {
                waiting_run(tx)?;
                panic!("测试用的崩溃")
            })
            .await;
        assert_eq!(outcome.unwrap_err().code, "internal_error");
        let count = db
            .read(|conn| {
                Ok(conn.query_row("SELECT COUNT(*) FROM runs", [], |row| row.get::<_, i64>(0))?)
            })
            .await
            .unwrap();
        assert_eq!(count, 0);
    }
}
