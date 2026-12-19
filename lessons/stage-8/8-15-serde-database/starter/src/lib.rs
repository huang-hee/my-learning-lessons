use std::{error::Error, path::Path};

use sqlx::{SqlitePool, sqlite::SqliteConnectOptions};

pub type StoreResult<T> = Result<T, Box<dyn Error + Send + Sync>>;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PolicyCheck {
    pub library: String,
    pub document: String,
    pub version: String,
    pub nightly_limit: u32,
}

pub fn encode_check(_check: &PolicyCheck) -> serde_json::Result<String> {
    Ok("null".into())
}

pub fn decode_check(_payload: &str) -> serde_json::Result<PolicyCheck> {
    Ok(PolicyCheck {
        library: String::new(),
        document: String::new(),
        version: String::new(),
        nightly_limit: 0,
    })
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

    pub async fn append(&self, _id: &str, _entries: &[ReviewEntry]) -> StoreResult<()> {
        Ok(())
    }

    pub async fn close(self) {
        self.pool.close().await;
    }
}
