use sqlx::{Connection, SqliteConnection, sqlite::SqliteConnectOptions};

#[tokio::main(flavor = "current_thread")]
async fn main() -> sqlx::Result<()> {
    // 没有指定文件名时，打开的是只存在于这条连接里的内存数据库。
    let mut conn = SqliteConnection::connect_with(&SqliteConnectOptions::new()).await?;
    sqlx::raw_sql(
        "CREATE TABLE sessions (id TEXT PRIMARY KEY NOT NULL, title TEXT NOT NULL);
         CREATE TABLE session_checks (
             session_id TEXT NOT NULL REFERENCES sessions(id),
             seq INTEGER NOT NULL,
             PRIMARY KEY (session_id, seq)
         );
         INSERT INTO sessions VALUES ('A', '东京出差');
         INSERT INTO session_checks VALUES ('A', 1);",
    )
    .execute(&mut conn)
    .await?;

    for sql in [
        "INSERT INTO session_checks VALUES ('A', 1)",
        "INSERT INTO session_checks VALUES ('C', 1)",
        "INSERT INTO session_checks VALUES ('A', NULL)",
        "INSERT INTO session_cheks VALUES ('A', 2)",
    ] {
        println!("{sql}");
        if let Err(sqlx::Error::Database(error)) = sqlx::query(sql).execute(&mut conn).await {
            println!("  kind    {:?}", error.kind());
            println!("  code    {}", error.code().unwrap_or_default());
            println!("  message {}", error.message());
        }
    }
    Ok(())
}
