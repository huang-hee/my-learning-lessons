use std::{error::Error, fmt};

use sqlx::migrate::MigrateError;

pub type StoreResult<T> = Result<T, StoreError>;

/// 存储层交给调用者的失败，每一种对应不同的处理办法。
#[derive(Debug)]
pub enum StoreError {
    /// 要追加的会话不存在。
    SessionNotFound,
    /// 会话里已经有这个序号。
    DuplicateSeq(i64),
    /// 这个序号的记录和 JSON 互相转换不了，多半是文件里的内容坏了。
    Corrupt { seq: i64, source: serde_json::Error },
    /// 其余的数据库故障，例如磁盘写满、文件被锁、迁移对不上。
    Database(sqlx::Error),
}

impl fmt::Display for StoreError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::SessionNotFound => write!(f, "会话不存在"),
            Self::DuplicateSeq(seq) => write!(f, "序号 {seq} 已经有记录"),
            Self::Corrupt { seq, .. } => write!(f, "序号 {seq} 的记录无法和 JSON 互相转换"),
            Self::Database(_) => write!(f, "数据库操作失败"),
        }
    }
}

impl Error for StoreError {
    fn source(&self) -> Option<&(dyn Error + 'static)> {
        match self {
            Self::SessionNotFound | Self::DuplicateSeq(_) => None,
            Self::Corrupt { source, .. } => Some(source),
            Self::Database(source) => Some(source),
        }
    }
}

impl From<sqlx::Error> for StoreError {
    fn from(error: sqlx::Error) -> Self {
        Self::Database(error)
    }
}

impl From<MigrateError> for StoreError {
    fn from(error: MigrateError) -> Self {
        Self::Database(error.into())
    }
}
