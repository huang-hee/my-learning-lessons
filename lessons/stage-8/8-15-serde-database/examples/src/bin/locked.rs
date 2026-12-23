use std::time::{Duration, Instant};

use sqlx::{Connection, SqliteConnection, sqlite::SqliteConnectOptions};
use tokio::time::sleep;

const MAX: &str = "SELECT COALESCE(MAX(seq), 0) FROM checks";

/// 另一条连接占着写锁 300 毫秒，这期间用 begin 指定的方式读末尾、再写下一条。
async fn read_then_write(
    options: &SqliteConnectOptions,
    begin: &'static str,
) -> sqlx::Result<(i64, i64)> {
    let mut other = SqliteConnection::connect_with(options).await?;
    let mut mine = SqliteConnection::connect_with(options).await?;
    let mut held = other.begin_with("BEGIN IMMEDIATE").await?;
    let (mine, held) = tokio::join!(
        async {
            let mut tx = mine.begin_with(begin).await?;
            let last: i64 = sqlx::query_scalar(MAX).fetch_one(&mut *tx).await?;
            sqlx::query("INSERT INTO checks (seq) VALUES (?)")
                .bind(last + 1)
                .execute(&mut *tx)
                .await?;
            tx.commit().await?;
            Ok((last, last + 1))
        },
        async {
            sleep(Duration::from_millis(300)).await;
            sqlx::query("INSERT INTO checks (seq) SELECT MAX(seq) + 1 FROM checks")
                .execute(&mut *held)
                .await?;
            held.commit().await
        }
    );
    held?;
    mine
}

#[tokio::main(flavor = "current_thread")]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let directory = tempfile::tempdir()?;
    let options = SqliteConnectOptions::new()
        .filename(directory.path().join("locked.db"))
        .create_if_missing(true);
    let mut conn = SqliteConnection::connect_with(&options).await?;
    sqlx::raw_sql("CREATE TABLE checks (seq INTEGER PRIMARY KEY); INSERT INTO checks VALUES (1);")
        .execute(&mut conn)
        .await?;

    for (label, wait, begin) in [
        ("不等待，BEGIN IMMEDIATE", 0, "BEGIN IMMEDIATE"),
        ("最多等 5 秒，BEGIN IMMEDIATE", 5, "BEGIN IMMEDIATE"),
        ("最多等 5 秒，BEGIN", 5, "BEGIN"),
    ] {
        let options = options.clone().busy_timeout(Duration::from_secs(wait));
        let start = Instant::now();
        let result = read_then_write(&options, begin).await;
        let waited = start.elapsed() >= Duration::from_millis(300);
        println!("{label}");
        match result {
            Ok((last, next)) => println!("  等到对方提交：{waited}，读到 {last}，写入 {next}"),
            Err(error) => println!("  {error}"),
        }
    }
    Ok(())
}
