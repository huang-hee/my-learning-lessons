use std::{error::Error, path::Path, time::Duration};

use session_store::{
    PolicyCheck, ReviewEntry, SessionStore, StoreError, Verdict, decode_check, encode_check,
};
use sqlx::{Connection, SqliteConnection, sqlite::SqliteConnectOptions};

type AnyResult<T> = Result<T, Box<dyn Error>>;

fn check(library: &str, version: &str, nightly_limit: u32, verdict: Verdict) -> PolicyCheck {
    PolicyCheck {
        library: library.into(),
        document: "expense-policy".into(),
        version: version.into(),
        nightly_limit,
        verdict,
    }
}

/// 调用者看错误种类决定下一步，不去翻错误文字。
fn describe<T>(result: Result<T, StoreError>) -> String {
    match result {
        Ok(_) => "写入成功".into(),
        Err(StoreError::SessionNotFound) => "会话不存在，HTTP 接口回答 404".into(),
        Err(StoreError::DuplicateSeq(seq)) => format!("序号 {seq} 冲突，HTTP 接口回答 409"),
        Err(error) => format!("{error}，HTTP 接口回答 500"),
    }
}

async fn show_transaction_visibility(path: &Path) -> AnyResult<()> {
    const COUNT: &str = "SELECT COUNT(*) FROM session_checks WHERE seq = 4";
    let options = SqliteConnectOptions::new().filename(path);
    let mut writer = SqliteConnection::connect_with(&options).await?;
    let mut reader = SqliteConnection::connect_with(&options).await?;
    let mut tx = writer.begin().await?;
    sqlx::query("INSERT INTO session_checks (session_id, seq, payload) VALUES (?, ?, ?)")
        .bind("出差 A")
        .bind(4)
        .bind(encode_check(&check(
            "finance",
            "v1",
            480,
            Verdict::Pending,
        ))?)
        .execute(&mut *tx)
        .await?;

    let before: i64 = sqlx::query_scalar(COUNT).fetch_one(&mut reader).await?;
    println!("提交前，另一连接看到 {before} 条");
    tx.commit().await?;
    let after: i64 = sqlx::query_scalar(COUNT).fetch_one(&mut reader).await?;
    println!("提交后，另一连接看到 {after} 条");
    reader.close().await?;
    writer.close().await?;
    Ok(())
}

/// 另一条连接占着写锁 200 毫秒，期间存储层也要追加。
async fn show_waiting_writer(path: &Path, store: &SessionStore) -> AnyResult<()> {
    let options = SqliteConnectOptions::new().filename(path);
    let mut other = SqliteConnection::connect_with(&options).await?;
    let tx = other.begin_with("BEGIN IMMEDIATE").await?;
    let record = check("travel", "v2", 650, Verdict::Pending);
    let (result, _) = tokio::join!(store.append_next("出差 A", &record), async {
        tokio::time::sleep(Duration::from_millis(200)).await;
        tx.commit().await
    });
    match result {
        Ok(0) => println!("append_next 还没有写"),
        Ok(seq) => println!("等对方提交后写入成功，分到序号 {seq}"),
        Err(error) => println!("没有写进去：{error:?}"),
    }
    other.close().await?;
    Ok(())
}

#[tokio::main(flavor = "current_thread")]
async fn main() -> AnyResult<()> {
    let v1 = check("travel", "v1", 500, Verdict::OverLimit { exceeded: 100 });
    let v2 = check("travel", "v2", 650, Verdict::WithinLimit);

    println!("第 1 幕 · 核对结果转成 JSON");
    let json = encode_check(&v1)?;
    println!("{json}");
    println!(
        "还原成原值：{}",
        decode_check(&json).is_ok_and(|check| check == v1)
    );
    println!("拒绝缺字段的 JSON：{}", decode_check("{}").is_err());
    let old =
        r#"{"library":"travel","document":"expense-policy","version":"v1","nightly_limit":500}"#;
    match decode_check(old) {
        Ok(check) => println!("旧记录没有结论，读成：{:?}", check.verdict),
        Err(error) => println!("旧记录读不出来：{error}"),
    }

    println!("第 2 幕 · 关掉连接池，再打开同一个文件");
    let directory = tempfile::tempdir()?;
    let path = directory.path().join("会话笔记.db");
    let store = SessionStore::open(&path).await?;
    store.create_session("出差 A", "东京出差").await?;
    store.create_session("出差 B", "独立会话").await?;
    let first = [
        ReviewEntry { seq: 1, check: v1 },
        ReviewEntry { seq: 2, check: v2 },
    ];
    store.append("出差 A", &first).await?;
    store.close().await;

    let store = SessionStore::open(&path).await?;
    for ReviewEntry { check, .. } in store.checks("出差 A").await? {
        println!(
            "{}/{} {}：每晚 {} 元，{:?}",
            check.library, check.document, check.version, check.nightly_limit, check.verdict
        );
    }
    println!(
        "出差 B 的核对记录：{} 条",
        store.checks("出差 B").await?.len()
    );

    println!("第 3 幕 · 第二条冲突后的批次结果");
    let [old, _] = first;
    let new = ReviewEntry {
        seq: 3,
        check: check("finance", "v1", 480, Verdict::Pending),
    };
    let batch = [new, old];
    println!("出差 A：{}", describe(store.append("出差 A", &batch).await));
    println!("出差 A 剩下 {} 条", store.checks("出差 A").await?.len());
    println!("出差 C：{}", describe(store.append("出差 C", &batch).await));

    if !store.checks("出差 A").await?.is_empty() {
        println!("第 4 幕 · 同一数据库的两条连接");
        show_transaction_visibility(&path).await?;
        show_waiting_writer(&path, &store).await?;
    }
    store.close().await;
    Ok(())
}
