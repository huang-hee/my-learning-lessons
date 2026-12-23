use sqlx::{AssertSqlSafe, Connection, FromRow, Row, SqliteConnection};

#[derive(Debug, FromRow)]
#[allow(dead_code)] // 只用来打印
struct Session {
    id: String,
    title: String,
}

#[tokio::main(flavor = "current_thread")]
async fn main() -> sqlx::Result<()> {
    let mut conn = SqliteConnection::connect("sqlite::memory:").await?;
    sqlx::raw_sql(
        "CREATE TABLE sessions (id TEXT PRIMARY KEY NOT NULL, title TEXT NOT NULL);
         INSERT INTO sessions VALUES ('A', '东京出差'), ('B', '薪酬讨论');",
    )
    .execute(&mut conn)
    .await?;

    let row = sqlx::query("SELECT id, title FROM sessions WHERE id = ?")
        .bind("A")
        .fetch_one(&mut conn)
        .await?;
    println!("query：{}", row.try_get::<String, _>("title")?);
    let (id, title): (String, String) = sqlx::query_as("SELECT id, title FROM sessions")
        .fetch_one(&mut conn)
        .await?;
    println!("query_as 读成元组：{id} {title}");
    let sessions: Vec<Session> = sqlx::query_as("SELECT title, id FROM sessions ORDER BY id")
        .fetch_all(&mut conn)
        .await?;
    println!("query_as 读成结构体：{sessions:?}");

    // 搜索框里收到的文字。
    let typed = "没有这个会话' OR '1'='1";
    let bound: Vec<Session> = sqlx::query_as("SELECT id, title FROM sessions WHERE id = ?")
        .bind(typed)
        .fetch_all(&mut conn)
        .await?;
    println!("绑定：查到 {} 条", bound.len());
    let sql = format!("SELECT id, title FROM sessions WHERE id = '{typed}'");
    let joined: Vec<Session> = sqlx::query_as(AssertSqlSafe(sql))
        .fetch_all(&mut conn)
        .await?;
    println!("拼接：查到 {} 条，{joined:?}", joined.len());
    Ok(())
}
