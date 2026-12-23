use std::time::Duration;

use sqlx::{
    SqlitePool,
    sqlite::{SqliteConnectOptions, SqlitePoolOptions},
};
use tokio::{task::JoinSet, time::sleep};

/// 40 个请求同时来，每个拿着写锁工作 10 毫秒。
async fn failures(pool: SqlitePool) -> usize {
    let mut requests = JoinSet::new();
    for _ in 0..40 {
        let pool = pool.clone();
        requests.spawn(async move {
            let tx = pool.begin_with("BEGIN IMMEDIATE").await?;
            sleep(Duration::from_millis(10)).await;
            tx.commit().await
        });
    }
    let done = requests.join_all().await;
    done.iter().filter(|result| result.is_err()).count()
}

#[tokio::main(flavor = "current_thread")]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let directory = tempfile::tempdir()?;
    let options = SqliteConnectOptions::new()
        .filename(directory.path().join("pool.db"))
        .create_if_missing(true)
        .busy_timeout(Duration::from_millis(100));
    for size in [40, 1] {
        let pool = SqlitePoolOptions::new()
            .max_connections(size)
            .connect_with(options.clone())
            .await?;
        println!("上限 {size}：40 个请求失败 {} 个", failures(pool).await);
    }

    println!("上限 1，事务里又向池子要连接");
    let pool = SqlitePoolOptions::new()
        .max_connections(1)
        .acquire_timeout(Duration::from_millis(200))
        .connect_with(options)
        .await?;
    let _tx = pool.begin().await?;
    if let Err(error) = sqlx::query("SELECT 1").execute(&pool).await {
        println!("  {error}");
    }
    Ok(())
}
