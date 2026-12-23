mod error;

pub use error::{StoreError, StoreResult};

use std::path::Path;

use serde::{Deserialize, Serialize};
use sqlx::{SqlitePool, sqlite::SqliteConnectOptions};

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

    pub async fn checks(&self, _id: &str) -> StoreResult<Vec<ReviewEntry>> {
        Ok(Vec::new())
    }

    /// 追加一批记录，要么全部写入，要么一条也不留。
    pub async fn append(&self, _id: &str, _entries: &[ReviewEntry]) -> StoreResult<()> {
        Ok(())
    }

    /// 把记录接在会话末尾，返回分到的序号。序号从 1 开始。
    pub async fn append_next(&self, _id: &str, _check: &PolicyCheck) -> StoreResult<i64> {
        Ok(0)
    }

    pub async fn close(self) {
        self.pool.close().await;
    }
}
