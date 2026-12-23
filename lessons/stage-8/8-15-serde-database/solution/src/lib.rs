mod error;

pub use error::{StoreError, StoreResult};

use std::path::Path;

use serde::{Deserialize, Serialize};
use sqlx::{SqliteConnection, SqlitePool, error::ErrorKind, sqlite::SqliteConnectOptions};

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "status", rename_all = "snake_case")]
pub enum Verdict {
    #[default]
    Pending,
    WithinLimit,
    OverLimit {
        exceeded: u32,
    },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PolicyCheck {
    pub library: String,
    pub document: String,
    pub version: String,
    pub nightly_limit: u32,
    #[serde(default)]
    pub verdict: Verdict,
}

pub fn encode_check(check: &PolicyCheck) -> serde_json::Result<String> {
    serde_json::to_string(check)
}

pub fn decode_check(payload: &str) -> serde_json::Result<PolicyCheck> {
    serde_json::from_str(payload)
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ReviewEntry {
    pub seq: i64,
    pub check: PolicyCheck,
}

pub struct SessionStore {
    pool: SqlitePool,
}

impl SessionStore {
    pub async fn open(path: &Path) -> StoreResult<Self> {
        let options = SqliteConnectOptions::new()
            .filename(path)
            .create_if_missing(true)
            .foreign_keys(true);
        let pool = SqlitePool::connect_with(options).await?;
        sqlx::migrate!().run(&pool).await?;
        Ok(Self { pool })
    }

    pub async fn create_session(&self, id: &str, title: &str) -> StoreResult<()> {
        sqlx::query("INSERT INTO sessions (id, title) VALUES (?, ?)")
            .bind(id)
            .bind(title)
            .execute(&self.pool)
            .await?;
        Ok(())
    }

    pub async fn session_title(&self, id: &str) -> StoreResult<Option<String>> {
        let title = sqlx::query_scalar("SELECT title FROM sessions WHERE id = ?")
            .bind(id)
            .fetch_optional(&self.pool)
            .await?;
        Ok(title)
    }

    pub async fn checks(&self, id: &str) -> StoreResult<Vec<ReviewEntry>> {
        let rows = sqlx::query_as::<_, (i64, String)>(
            "SELECT seq, payload FROM session_checks WHERE session_id = ? ORDER BY seq",
        )
        .bind(id)
        .fetch_all(&self.pool)
        .await?;
        rows.into_iter()
            .map(|(seq, payload)| match decode_check(&payload) {
                Ok(check) => Ok(ReviewEntry { seq, check }),
                Err(source) => Err(StoreError::Corrupt { seq, source }),
            })
            .collect()
    }

    /// 追加一批记录，要么全部写入，要么一条也不留。
    pub async fn append(&self, id: &str, entries: &[ReviewEntry]) -> StoreResult<()> {
        let mut tx = self.pool.begin().await?;
        for entry in entries {
            insert(&mut tx, id, entry.seq, &entry.check).await?;
        }
        tx.commit().await?;
        Ok(())
    }

    /// 把记录接在会话末尾，返回分到的序号。序号从 1 开始。
    pub async fn append_next(&self, id: &str, check: &PolicyCheck) -> StoreResult<i64> {
        let mut tx = self.pool.begin_with("BEGIN IMMEDIATE").await?;
        let seq = sqlx::query_scalar::<_, i64>(
            "SELECT COALESCE(MAX(seq), 0) + 1 FROM session_checks WHERE session_id = ?",
        )
        .bind(id)
        .fetch_one(&mut *tx)
        .await?;
        insert(&mut tx, id, seq, check).await?;
        tx.commit().await?;
        Ok(seq)
    }

    pub async fn close(self) {
        self.pool.close().await;
    }
}

/// 写入一条记录，约束不通过时说明是哪一种。
async fn insert(
    conn: &mut SqliteConnection,
    id: &str,
    seq: i64,
    check: &PolicyCheck,
) -> StoreResult<()> {
    let payload = encode_check(check).map_err(|source| StoreError::Corrupt { seq, source })?;
    sqlx::query("INSERT INTO session_checks (session_id, seq, payload) VALUES (?, ?, ?)")
        .bind(id)
        .bind(seq)
        .bind(payload)
        .execute(conn)
        .await
        .map_err(
            |error| match error.as_database_error().map(|db| db.kind()) {
                Some(ErrorKind::ForeignKeyViolation) => StoreError::SessionNotFound,
                Some(ErrorKind::UniqueViolation) => StoreError::DuplicateSeq(seq),
                _ => StoreError::Database(error),
            },
        )?;
    Ok(())
}
