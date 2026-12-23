use sqlx::{Connection, SqliteConnection};

#[tokio::main(flavor = "current_thread")]
async fn main() -> sqlx::Result<()> {
    let mut conn = SqliteConnection::connect("sqlite:target/tour.db").await?;
    let session = sqlx::query!("SELECT id, titel FROM sessions WHERE id = ?", "A")
        .fetch_one(&mut conn)
        .await?;
    println!("{}", session.title);
    Ok(())
}
