use std::path::Path;

use session_store::{
    PolicyCheck, ReviewEntry, SessionStore, StoreResult, decode_check, encode_check,
};
use sqlx::{Connection, SqliteConnection, sqlite::SqliteConnectOptions};

fn review(seq: i64, library: &str, version: &str, nightly_limit: u32) -> ReviewEntry {
    ReviewEntry {
        seq,
        check: PolicyCheck {
            library: library.into(),
            document: "expense-policy".into(),
            version: version.into(),
            nightly_limit,
        },
    }
}

async fn show_transaction_visibility(path: &Path, entry: &ReviewEntry) -> StoreResult<()> {
    let options = SqliteConnectOptions::new().filename(path);
    let mut writer = SqliteConnection::connect_with(&options).await?;
    let mut reader = SqliteConnection::connect_with(&options).await?;
    let mut tx = writer.begin().await?;
    sqlx::query("INSERT INTO session_checks (session_id, seq, payload) VALUES (?, ?, ?)")
        .bind("出差 A")
        .bind(entry.seq)
        .bind(encode_check(&entry.check)?)
        .execute(&mut *tx)
        .await?;

    let count = sqlx::query_scalar::<_, i64>("SELECT COUNT(*) FROM session_checks WHERE seq = ?")
        .bind(entry.seq);
    println!(
        "提交前，另一连接看到 {} 条",
        count.fetch_one(&mut reader).await?
    );
    tx.commit().await?;
    let count = sqlx::query_scalar::<_, i64>("SELECT COUNT(*) FROM session_checks WHERE seq = ?")
        .bind(entry.seq);
    println!(
        "提交后，另一连接看到 {} 条",
        count.fetch_one(&mut reader).await?
    );
    reader.close().await?;
    writer.close().await?;
    Ok(())
}

#[tokio::main(flavor = "current_thread")]
async fn main() -> StoreResult<()> {
    let v1 = review(1, "travel", "v1", 500);
    let v2 = review(2, "travel", "v2", 650);

    println!("第 1 幕 · 核对结果转成 JSON");
    let json = encode_check(&v1.check)?;
    println!("{json}");
    println!(
        "还原成原值：{}",
        decode_check(&json).is_ok_and(|check| check == v1.check)
    );
    println!("拒绝缺字段的 JSON：{}", decode_check("{}").is_err());

    println!("第 2 幕 · 关掉连接池，再打开同一个文件");
    let directory = tempfile::tempdir()?;
    let path = directory.path().join("会话笔记.db");
    let store = SessionStore::open(&path).await?;
    store.create_session("出差 A", "东京出差").await?;
    store.create_session("出差 B", "独立会话").await?;
    store.append("出差 A", &[v1.clone(), v2.clone()]).await?;
    store.close().await;

    let store = SessionStore::open(&path).await?;
    for entry in store.checks("出差 A").await? {
        let check = entry.check;
        println!(
            "{}/{} {}：每晚 {} 元",
            check.library, check.document, check.version, check.nightly_limit
        );
    }
    println!(
        "出差 B 的核对记录：{} 条",
        store.checks("出差 B").await?.len()
    );

    println!("第 3 幕 · 第二条冲突后的批次结果");
    let new = review(3, "finance", "v1", 480);
    let result = store.append("出差 A", &[new, v1]).await;
    println!("拒绝重复序号：{}", result.is_err());
    println!("出差 A 剩下 {} 条", store.checks("出差 A").await?.len());

    if !store.checks("出差 A").await?.is_empty() {
        println!("第 4 幕 · 同一数据库的两条连接");
        show_transaction_visibility(&path, &review(4, "finance", "v1", 480)).await?;
    }
    store.close().await;
    Ok(())
}
