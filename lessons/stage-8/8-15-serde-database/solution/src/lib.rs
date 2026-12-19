use std::{error::Error, path::Path};

use serde::{Deserialize, Serialize};
use sqlx::{SqlitePool, sqlite::SqliteConnectOptions};

pub type StoreResult<T> = Result<T, Box<dyn Error + Send + Sync>>;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PolicyCheck {
    pub library: String,
    pub document: String,
    pub version: String,
    pub nightly_limit: u32,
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
            .map(|(seq, payload)| {
                Ok(ReviewEntry {
                    seq,
                    check: decode_check(&payload)?,
                })
            })
            .collect()
    }

    pub async fn append(&self, id: &str, entries: &[ReviewEntry]) -> StoreResult<()> {
        let mut tx = self.pool.begin().await?;
        for entry in entries {
            sqlx::query("INSERT INTO session_checks (session_id, seq, payload) VALUES (?, ?, ?)")
                .bind(id)
                .bind(entry.seq)
                .bind(encode_check(&entry.check)?)
                .execute(&mut *tx)
                .await?;
        }
        tx.commit().await?;
        Ok(())
    }

    pub async fn close(self) {
        self.pool.close().await;
    }
}
