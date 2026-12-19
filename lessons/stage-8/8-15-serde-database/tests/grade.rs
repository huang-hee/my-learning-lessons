use std::{fmt::Debug, path::Path};

use serde_json::{Value, json};
use session_store::{PolicyCheck, ReviewEntry, SessionStore, decode_check, encode_check};
use sqlx::{Connection, SqliteConnection, migrate::Migrator, sqlite::SqliteConnectOptions};

fn require<T, E: Debug>(result: Result<T, E>, action: &str) -> T {
    match result {
        Ok(value) => value,
        Err(error) => panic!("{action}没有成功\n期望：操作成功\n实际：返回错误 {error:?}"),
    }
}

fn expect<T: PartialEq + Debug>(actual: T, expected: T, reason: &str) {
    if actual != expected {
        panic!("{reason}\n期望：{expected:?}\n实际：{actual:?}");
    }
}

fn review(
    seq: i64,
    library: &str,
    document: &str,
    version: &str,
    nightly_limit: u32,
) -> ReviewEntry {
    ReviewEntry {
        seq,
        check: PolicyCheck {
            library: library.into(),
            document: document.into(),
            version: version.into(),
            nightly_limit,
        },
    }
}

async fn open(path: &Path) -> SessionStore {
    require(SessionStore::open(path).await, "打开数据库并运行迁移")
}

async fn connect_existing(path: &Path) -> SqliteConnection {
    let options = SqliteConnectOptions::new().filename(path);
    require(
        SqliteConnection::connect_with(&options).await,
        "连到已有的 SQLite 文件",
    )
}

#[test]
fn round_trip_json() {
    for entry in [
        review(1, "travel", "expense-policy", "v2", 650),
        review(2, "财务", "审计 \"规则\"\n附件", "v3", 720),
    ] {
        let check = entry.check;
        let payload = require(encode_check(&check), "把核对结果转换为 JSON");
        let actual: Value = require(serde_json::from_str(&payload), "解析编码产生的 JSON");
        expect(
            actual,
            json!({
                "library": check.library,
                "document": check.document,
                "version": check.version,
                "nightly_limit": check.nightly_limit
            }),
            "JSON 没有保留四个核对字段及其类型",
        );
        expect(
            require(decode_check(&payload), "还原核对结果"),
            check,
            "JSON 往返后数据变了",
        );
    }

    let external = r#"{"version":"v4","nightly_limit":801,"document":"住宿","library":"travel"}"#;
    expect(
        require(decode_check(external), "解析外部传入的 JSON"),
        review(9, "travel", "住宿", "v4", 801).check,
        "解码依赖了 JSON 字段顺序或先前的编码结果",
    );
}

#[test]
fn reject_bad_json() {
    let valid = json!({
        "library": "travel",
        "document": "expense-policy",
        "version": "v2",
        "nightly_limit": 650
    });
    for field in ["library", "document", "version", "nightly_limit"] {
        let mut incomplete = valid.clone();
        if let Value::Object(fields) = &mut incomplete {
            fields.remove(field);
        }
        if let Ok(check) = decode_check(&incomplete.to_string()) {
            panic!("解码时接受了缺少 {field} 的 JSON\n期望：返回 Err\n实际：得到了 {check:?}");
        }
    }
    for payload in [
        "{",
        r#"{"library":"travel","document":"expense-policy","version":"v2","nightly_limit":"650"}"#,
        r#"{"library":"travel","document":"expense-policy","version":"v2","nightly_limit":-1}"#,
    ] {
        if let Ok(check) = decode_check(payload) {
            panic!("解码时接受了无效输入 {payload}\n期望：返回 Err\n实际：得到了 {check:?}");
        }
    }
}

#[test]
fn upgrade_old_file() {
    runtime().block_on(async {
        let temp = require(tempfile::tempdir(), "创建测试目录");
        let path = temp.path().join("升级 记录.db");
        let dir = temp.path().join("previous");
        require(std::fs::create_dir(&dir), "创建第 1 版迁移目录");
        require(
            std::fs::write(
                dir.join("0001_sessions.sql"),
                // 旧文件的迁移记录必须来自已交付的 SQL，才能检查升级时的兼容性。
                include_str!("fixtures/0001_sessions.sql"),
            ),
            "写入第 1 版迁移文件",
        );
        let options = SqliteConnectOptions::new()
            .filename(&path)
            .create_if_missing(true);
        let mut old = require(
            SqliteConnection::connect_with(&options).await,
            "创建第 1 版数据库",
        );
        let migrator = require(Migrator::new(dir).await, "加载第 1 版迁移");
        require(migrator.run(&mut old).await, "运行第 1 版迁移");
        require(
            sqlx::query("INSERT INTO sessions (id, title) VALUES (?, ?)")
                .bind("existing")
                .bind("升级前的差旅记录")
                .execute(&mut old)
                .await,
            "保存升级前的会话",
        );
        require(old.close().await, "关闭第 1 版数据库");

        let store = require(
            SessionStore::open(&path).await,
            "保留原始第 1 版迁移并升级已有数据库",
        );
        expect(
            require(
                store.session_title("existing").await,
                "读取升级前的会话标题",
            ),
            Some("升级前的差旅记录".into()),
            "升级后丢了第 1 版会话",
        );
        store.close().await;
        let mut upgraded = connect_existing(&path).await;
        let versions = require(
            sqlx::query_scalar::<_, i64>(
                "SELECT version FROM _sqlx_migrations WHERE success ORDER BY version",
            )
            .fetch_all(&mut upgraded)
            .await,
            "读取成功的迁移版本",
        );
        expect(versions, vec![1, 2], "迁移账本缺少已执行的新版本或旧版本");
        let count = require(
            sqlx::query_scalar::<_, i64>("SELECT COUNT(*) FROM session_checks")
                .fetch_one(&mut upgraded)
                .await,
            "查询第 2 版迁移新增的核对表",
        );
        expect(count, 0, "升级后新记录表应当为空");
        require(upgraded.close().await, "关闭升级后的连接");
    });
}

#[test]
fn keep_checks_on_reopen() {
    runtime().block_on(async {
        let temp = require(tempfile::tempdir(), "创建测试目录");
        let path = temp.path().join("差旅 核对.db");
        let store = open(&path).await;
        let first = review(2, "travel", "expense-policy", "v1", 500);
        let second = review(3, "finance", "expense-policy", "v1", 480);
        let third = review(9, "travel", "expense-policy", "v2", 650);
        require(store.create_session("reopen", "差旅").await, "新建会话");
        require(
            store
                .append("reopen", &[third.clone(), first.clone(), second.clone()])
                .await,
            "按 9、2、3 的顺序写入三条数据",
        );
        store.close().await;

        // SQLite 可能按索引顺序返回未排序的查询。本索引让这种查询读出降序。
        let mut conn = connect_existing(&path).await;
        require(
            sqlx::query(
                "CREATE INDEX grade_checks_desc ON session_checks (session_id, seq DESC, payload)",
            )
            .execute(&mut conn)
            .await,
            "给持久化的数据添加降序索引",
        );
        require(conn.close().await, "关闭添加索引的连接");

        let store = open(&path).await;
        expect(
            require(store.checks("reopen").await, "重开数据库后读取核对记录"),
            vec![first, second, third],
            "重开后没有按序号读回完整记录",
        );

        let mut conn = connect_existing(&path).await;
        // 只在造坏行的连接上临时跳过 CHECK，应用连接仍使用原有约束。
        require(
            sqlx::query("PRAGMA ignore_check_constraints = ON")
                .execute(&mut conn)
                .await,
            "在测试连接上临时跳过 CHECK 约束",
        );
        require(
            sqlx::query(
                "INSERT INTO session_checks (session_id, seq, payload) VALUES ('reopen', 10, '{')",
            )
            .execute(&mut conn)
            .await,
            "准备一条包含损坏 JSON 的核对记录",
        );
        require(conn.close().await, "关闭插入测试数据的连接");
        if let Ok(entries) = store.checks("reopen").await {
            panic!("读取会话时没有报告损坏的核对记录\n期望：返回 Err\n实际：返回了 {entries:?}");
        }
        store.close().await;
    });
}

#[test]
fn scope_checks_to_session() {
    runtime().block_on(async {
        let temp = require(tempfile::tempdir(), "创建测试目录");
        let store = open(&temp.path().join("scoped.db")).await;
        let sessions = [
            ("杭州'一", review(4, "travel", "expense-policy", "v1", 500)),
            ("杭州'二", review(4, "finance", "expense-policy", "v1", 480)),
            ("Trip", review(1, "travel", "expense-policy", "v1", 500)),
            ("trip", review(1, "travel", "expense-policy", "v2", 650)),
        ];
        for (id, entry) in &sessions {
            require(
                store.create_session(id, "差旅 \"核对\"").await,
                &format!("新建会话 {id:?}"),
            );
            require(
                store.append(id, std::slice::from_ref(entry)).await,
                "给不同会话写入相同序号",
            );
        }
        for (id, entry) in sessions {
            expect(
                require(store.checks(id).await, &format!("读取会话 {id:?}")),
                vec![entry],
                &format!("会话 {id:?} 混入其他会话的记录或丢了自己的记录"),
            );
        }
        expect(
            require(store.checks("missing").await, "查询无记录的会话"),
            Vec::new(),
            "无记录的会话读到了其他会话的数据",
        );
        store.close().await;
    });
}

#[test]
fn reject_orphan_checks() {
    runtime().block_on(async {
        let temp = require(tempfile::tempdir(), "创建测试目录");
        let path = temp.path().join("foreign-key.db");
        let store = open(&path).await;
        require(store.create_session("valid", "已有会话").await, "新建会话");
        let check = review(1, "travel", "expense-policy", "v1", 500);
        require(
            store.append("valid", std::slice::from_ref(&check)).await,
            "写入合法会话",
        );
        let result = store.append("missing", &[check]).await;
        expect(result.is_err(), true, "无会话可挂靠的记录被接受了");
        let mut conn = connect_existing(&path).await;
        let count = require(
            sqlx::query_scalar::<_, i64>(
                "SELECT COUNT(*) FROM session_checks WHERE session_id = ?",
            )
            .bind("missing")
            .fetch_one(&mut conn)
            .await,
            "检查文件里是否写入了无会话的记录",
        );
        expect(count, 0, "返回错误后数据库里仍然有孤立记录");
        require(conn.close().await, "关闭检查孤立记录的连接");
        store.close().await;
    });
}

#[test]
fn rollback_whole_batch() {
    runtime().block_on(async {
        let temp = require(tempfile::tempdir(), "创建测试目录");
        let path = temp.path().join("atomic.db");
        let store = open(&path).await;
        let reader = open(&path).await;
        require(store.create_session("batch", "已核对").await, "新建会话");
        let original = review(2, "travel", "expense-policy", "v1", 500);
        require(
            store.append("batch", std::slice::from_ref(&original)).await,
            "写入旧记录",
        );
        expect(
            require(reader.checks("batch").await, "另一连接读取已提交记录"),
            vec![original.clone()],
            "已经返回成功的写入没有对另一连接可见",
        );
        let fresh = review(8, "finance", "expense-policy", "v1", 480);
        let duplicate = review(2, "travel", "expense-policy", "v2", 650);
        let result = store.append("batch", &[fresh.clone(), duplicate]).await;
        expect(result.is_err(), true, "有重复序号的批次没有返回错误");
        expect(
            require(reader.checks("batch").await, "另一连接读取回滚后的记录"),
            vec![original.clone()],
            "失败的批次留下了部分记录，或者改掉了此前已提交的数据",
        );
        require(
            store.append("batch", std::slice::from_ref(&fresh)).await,
            "去掉冲突项后重试",
        );
        expect(
            require(reader.checks("batch").await, "另一连接读取重试结果"),
            vec![original, fresh],
            "去掉冲突项后重试仍没有写出完整记录",
        );
        reader.close().await;
        store.close().await;
    });
}

fn runtime() -> tokio::runtime::Runtime {
    require(
        tokio::runtime::Builder::new_current_thread()
            .enable_time()
            .build(),
        "启动测试运行时",
    )
}
