use std::path::Path;

use rusqlite::{Connection, OptionalExtension, TransactionBehavior, params};

use crate::{Error, LocalState, Note, Pending, Scope};

// #region 打开应用数据库
pub(crate) fn open(app_data_dir: &Path) -> rusqlite::Result<Connection> {
    let db = Connection::open(app_data_dir.join("desktop.sqlite3"))?;
    db.execute_batch(
        "CREATE TABLE IF NOT EXISTS installation (
            singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
            device_id TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS notes (
            workspace_id TEXT NOT NULL,
            event_id TEXT NOT NULL,
            version INTEGER NOT NULL,
            text TEXT NOT NULL,
            pending_key TEXT,
            pending_base INTEGER,
            pending_text TEXT,
            conflict_version INTEGER,
            conflict_text TEXT,
            PRIMARY KEY (workspace_id, event_id)
        );",
    )?;
    Ok(db)
}
// #endregion 打开应用数据库

// #region 读取或写入设备编号
#[allow(dead_code)]
pub(crate) fn get_or_create_device(db: &Connection, candidate: &str) -> rusqlite::Result<String> {
    db.execute(
        "INSERT INTO installation VALUES (1, ?1) ON CONFLICT(singleton) DO NOTHING",
        [candidate],
    )?;
    db.query_row(
        "SELECT device_id FROM installation WHERE singleton = 1",
        [],
        |row| row.get(0),
    )
}
// #endregion 读取或写入设备编号

#[allow(dead_code)]
pub(crate) fn load(db: &Connection, scope: &Scope<'_>) -> rusqlite::Result<LocalState> {
    let found = db
        .query_row(
            "SELECT version, text, pending_key, pending_base, pending_text, conflict_version,
                conflict_text
         FROM notes WHERE workspace_id = ?1 AND event_id = ?2",
            params![scope.workspace_id, scope.event_id],
            |row| {
                let pending = match row.get::<_, Option<String>>(2)? {
                    Some(key) => Some(Pending {
                        key,
                        base_version: row.get(3)?,
                        text: row.get(4)?,
                    }),
                    None => None,
                };
                let conflict = match row.get::<_, Option<i64>>(5)? {
                    Some(version) => Some(Note {
                        version,
                        text: row.get(6)?,
                    }),
                    None => None,
                };
                Ok(LocalState {
                    note: Note {
                        version: row.get(0)?,
                        text: row.get(1)?,
                    },
                    pending,
                    conflict,
                })
            },
        )
        .optional()?;
    Ok(found.unwrap_or_default())
}

// #region 原子更新
#[allow(dead_code)]
pub(crate) fn update(
    db: &mut Connection,
    scope: &Scope<'_>,
    change: impl FnOnce(&mut LocalState) -> Result<(), Error>,
) -> Result<LocalState, Error> {
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let mut state = load(&tx, scope)?;
    change(&mut state)?;
    persist(&tx, scope, &state)?;
    tx.commit()?;
    Ok(state)
}
// #endregion 原子更新

fn persist(db: &Connection, scope: &Scope<'_>, state: &LocalState) -> rusqlite::Result<()> {
    let pending = state.pending.as_ref();
    let conflict = state.conflict.as_ref();
    db.execute(
        "INSERT INTO notes VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
         ON CONFLICT(workspace_id, event_id) DO UPDATE SET
             version = excluded.version, text = excluded.text,
             pending_key = excluded.pending_key, pending_base = excluded.pending_base,
             pending_text = excluded.pending_text, conflict_version = excluded.conflict_version,
             conflict_text = excluded.conflict_text",
        params![
            scope.workspace_id,
            scope.event_id,
            state.note.version,
            state.note.text,
            pending.map(|item| &item.key),
            pending.map(|item| item.base_version),
            pending.map(|item| &item.text),
            conflict.map(|item| item.version),
            conflict.map(|item| &item.text),
        ],
    )?;
    Ok(())
}
