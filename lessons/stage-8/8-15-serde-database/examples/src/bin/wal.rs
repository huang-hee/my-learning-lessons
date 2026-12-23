use std::time::Duration;

use sqlx::{
    Connection, SqliteConnection,
    sqlite::{SqliteConnectOptions, SqliteJournalMode},
};

const COUNT: &str = "SELECT COUNT(*) FROM checks";

#[tokio::main(flavor = "current_thread")]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let directory = tempfile::tempdir()?;
    for (name, mode) in [
        ("默认的回滚日志", SqliteJournalMode::Delete),
        ("WAL", SqliteJournalMode::Wal),
    ] {
        println!("{name}");
        let options = SqliteConnectOptions::new()
            .filename(directory.path().join(format!("{mode:?}.db")))
            .create_if_missing(true)
            .journal_mode(mode)
            .busy_timeout(Duration::from_millis(200));
        let mut writer = SqliteConnection::connect_with(&options).await?;
        sqlx::raw_sql("CREATE TABLE checks (seq INTEGER PRIMARY KEY)")
            .execute(&mut writer)
            .await?;

        // 读连接开着事务，正在导出报表。
        let mut reader = SqliteConnection::connect_with(&options).await?;
        let mut report = reader.begin().await?;
        let before: i64 = sqlx::query_scalar(COUNT).fetch_one(&mut *report).await?;

        match sqlx::query("INSERT INTO checks VALUES (1)")
            .execute(&mut writer)
            .await
        {
            Ok(_) => println!("  写入成功"),
            Err(error) => println!("  写入失败：{error}"),
        }
        let during: i64 = sqlx::query_scalar(COUNT).fetch_one(&mut *report).await?;
        report.commit().await?;
        let after: i64 = sqlx::query_scalar(COUNT).fetch_one(&mut reader).await?;
        println!("  报表两次都读到 {before}、{during} 条，结束后读到 {after} 条");
        reader.close().await?;
        writer.close().await?;
    }
    Ok(())
}
