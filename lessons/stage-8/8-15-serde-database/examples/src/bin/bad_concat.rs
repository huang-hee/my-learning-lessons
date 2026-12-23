use sqlx::{Connection, SqliteConnection};

#[tokio::main(flavor = "current_thread")]
async fn main() -> sqlx::Result<()> {
    let mut conn = SqliteConnection::connect("sqlite::memory:").await?;
    let id = std::env::args().nth(1).unwrap_or_default();
    let sql = format!("SELECT title FROM sessions WHERE id = '{id}'");
    sqlx::query(&sql).execute(&mut conn).await?;
    Ok(())
}
