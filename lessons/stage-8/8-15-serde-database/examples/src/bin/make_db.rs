use sqlx::{Connection, SqliteConnection, migrate::Migrator, sqlite::SqliteConnectOptions};

#[tokio::main(flavor = "current_thread")]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    std::fs::create_dir_all("target")?;
    let options = SqliteConnectOptions::new()
        .filename("target/tour.db")
        .create_if_missing(true);
    let mut conn = SqliteConnection::connect_with(&options).await?;
    let migrations = std::path::Path::new("../solution/migrations");
    Migrator::new(migrations).await?.run(&mut conn).await?;
    println!("已建好 target/tour.db");
    Ok(())
}
