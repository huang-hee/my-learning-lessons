use std::{fs, path::Path};

use sqlx::{SqlitePool, migrate::Migrator, sqlite::SqliteConnectOptions};

async fn start(name: &str, pool: &SqlitePool, dir: &Path) -> sqlx::Result<()> {
    match Migrator::new(dir).await?.run(pool).await {
        Ok(()) => println!("{name}：成功"),
        Err(error) => println!("{name}：{error}"),
    }
    Ok(())
}

#[tokio::main(flavor = "current_thread")]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let temp = tempfile::tempdir()?;
    let dir = temp.path().join("migrations");
    fs::create_dir(&dir)?;
    let options = SqliteConnectOptions::new()
        .filename(temp.path().join("app.db"))
        .create_if_missing(true);
    let pool = SqlitePool::connect_with(options).await?;

    let first = dir.join("0001_sessions.sql");
    let original = "CREATE TABLE sessions (id TEXT PRIMARY KEY NOT NULL);";
    fs::write(&first, original)?;
    start("第一次启动", &pool, &dir).await?;

    fs::write(&first, format!("{original}\n-- 会话表\n"))?;
    start("只加了一行注释", &pool, &dir).await?;

    fs::remove_file(&first)?;
    start("删掉执行过的文件", &pool, &dir).await?;

    fs::write(&first, original)?;
    fs::write(
        dir.join("0002_owner.sql"),
        "ALTER TABLE sessions ADD COLUMN owner TEXT;",
    )?;
    start("还原第 1 版，新增第 2 版", &pool, &dir).await?;

    println!("账本 _sqlx_migrations");
    let rows: Vec<(i64, String, String)> = sqlx::query_as(
        "SELECT version, description, substr(hex(checksum), 1, 12) FROM _sqlx_migrations",
    )
    .fetch_all(&pool)
    .await?;
    for (version, description, checksum) in rows {
        println!("  {version} {description} {checksum}…");
    }
    Ok(())
}
