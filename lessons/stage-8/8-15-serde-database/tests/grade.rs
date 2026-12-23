use std::{error::Error, fmt::Debug, marker::PhantomData, path::Path, time::Duration};

use serde::{Serialize, de::DeserializeOwned};
use serde_json::{Value, json};
use session_store::{
    PolicyCheck, ReviewEntry, SessionStore, StoreError, Verdict, decode_check, encode_check,
};
use sqlx::{Connection, SqliteConnection, migrate::Migrator, sqlite::SqliteConnectOptions};

fn require<T, E: Error + 'static>(result: Result<T, E>, action: &str) -> T {
    match result {
        Ok(value) => value,
        Err(error) => {
            // Debug 看得到是哪一种错误，最底层的文字说明原因，两样都给出来。
            let mut cause: &dyn Error = &error;
            while let Some(source) = cause.source() {
                cause = source;
            }
            panic!("{action}没有成功\n期望：操作成功\n实际：返回错误 {error:?}，原因是 {cause}")
        }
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
            verdict: Verdict::Pending,
        },
    }
}

/// 错误种类不对时，说明期望哪一种。
fn expect_error<T: Debug>(
    result: Result<T, StoreError>,
    accepts: impl Fn(&StoreError) -> bool,
    expected: &str,
    reason: &str,
) {
    match result {
        Err(error) if accepts(&error) => {}
        Err(error) => panic!("{reason}\n期望：返回 Err({expected})\n实际：返回 Err({error:?})"),
        Ok(value) => panic!("{reason}\n期望：返回 Err({expected})\n实际：返回 Ok({value:?})"),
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

/// 直接把学习者的类型交给 serde_json。类型实现了 Serialize 和 Deserialize 时，编译器选用这里的方法，
/// 否则退到下面 trait 里的同名方法。这样漏写时得到的是说明，不是判题文件的编译错误。
struct Direct<T>(PhantomData<T>);

impl<T: Serialize + DeserializeOwned> Direct<T> {
    fn write(&self, value: &T) -> Option<serde_json::Result<String>> {
        Some(serde_json::to_string(value))
    }

    fn read(&self, json: &str) -> Option<serde_json::Result<T>> {
        Some(serde_json::from_str(json))
    }
}

trait Unsupported<T> {
    fn write(&self, _value: &T) -> Option<serde_json::Result<String>> {
        None
    }

    fn read(&self, _json: &str) -> Option<serde_json::Result<T>> {
        None
    }
}

impl<T> Unsupported<T> for Direct<T> {}

fn supported<T>(result: Option<serde_json::Result<T>>, name: &str, action: &str) -> T {
    let Some(result) = result else {
        panic!(
            "{name} 不能直接交给 serde_json\n期望：{name} 实现了 Serialize 和 Deserialize，用 derive 生成或者自己写都可以\n实际：至少有一个没有实现"
        );
    };
    require(result, action)
}

#[test]
fn round_trip_json() {
    for (entry, verdict, expected) in [
        (
            review(1, "travel", "expense-policy", "v2", 650),
            Verdict::OverLimit { exceeded: 100 },
            json!({ "status": "over_limit", "exceeded": 100 }),
        ),
        (
            review(2, "财务", "审计 \"规则\"\n附件", "v3", 720),
            Verdict::WithinLimit,
            json!({ "status": "within_limit" }),
        ),
        (
            review(3, "travel", "expense-policy", "v1", 500),
            Verdict::Pending,
            json!({ "status": "pending" }),
        ),
    ] {
        let direct = Direct::<Verdict>(PhantomData);
        let written = supported(
            direct.write(&verdict),
            "Verdict",
            "用 serde_json::to_string 写出结论",
        );
        expect(
            require(serde_json::from_str::<Value>(&written), "解析写出的结论"),
            expected.clone(),
            "直接用 serde_json::to_string 写出的结论不对",
        );
        expect(
            supported(
                direct.read(&written),
                "Verdict",
                "用 serde_json::from_str 读回结论",
            ),
            verdict.clone(),
            "直接用 serde_json 往返后结论变了",
        );

        let check = PolicyCheck {
            verdict,
            ..entry.check
        };
        let expected = json!({
            "library": check.library,
            "document": check.document,
            "version": check.version,
            "nightly_limit": check.nightly_limit,
            "verdict": expected
        });
        let payload = require(encode_check(&check), "把核对结果转换为 JSON");
        expect(
            require(
                serde_json::from_str::<Value>(&payload),
                "解析编码产生的 JSON",
            ),
            expected.clone(),
            "JSON 的字段、类型或结论的写法不对",
        );
        expect(
            require(decode_check(&payload), "还原核对结果"),
            check.clone(),
            "JSON 往返后数据变了",
        );
        let direct = Direct::<PolicyCheck>(PhantomData);
        let written = supported(
            direct.write(&check),
            "PolicyCheck",
            "用 serde_json::to_string 写出核对结果",
        );
        expect(
            require(serde_json::from_str::<Value>(&written), "解析写出的 JSON"),
            expected,
            "直接用 serde_json::to_string 写出的核对结果不对",
        );
        expect(
            supported(
                direct.read(&written),
                "PolicyCheck",
                "用 serde_json::from_str 读回核对结果",
            ),
            check,
            "直接用 serde_json 往返后核对结果变了",
        );
    }

    let external = r#"{"verdict":{"exceeded":20,"status":"over_limit"},"version":"v4","nightly_limit":801,"document":"住宿","library":"travel"}"#;
    expect(
        require(decode_check(external), "解析外部传入的 JSON"),
        PolicyCheck {
            verdict: Verdict::OverLimit { exceeded: 20 },
            ..review(9, "travel", "住宿", "v4", 801).check
        },
        "解码依赖了 JSON 字段顺序或先前的编码结果",
    );
}

#[test]
fn read_other_versions() {
    let old =
        r#"{"library":"travel","document":"expense-policy","version":"v1","nightly_limit":500}"#;
    expect(
        require(decode_check(old), "读取没有 verdict 字段的旧记录"),
        review(1, "travel", "expense-policy", "v1", 500).check,
        "旧记录没有写结论，读回来应当是待核对",
    );
    let newer = r#"{"library":"travel","document":"expense-policy","version":"v3","nightly_limit":700,"verdict":{"status":"within_limit","reviewer":"li"},"currency":"CNY"}"#;
    expect(
        require(
            decode_check(newer),
            "读取新版程序写入、多了 currency 和 reviewer 的记录",
        ),
        PolicyCheck {
            verdict: Verdict::WithinLimit,
            ..review(1, "travel", "expense-policy", "v3", 700).check
        },
        "多出来的字段影响了认识的字段",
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
        r#"{"library":"travel","document":"expense-policy","version":"v2","nightly_limit":650,"verdict":{"status":"approved"}}"#,
        r#"{"library":"travel","document":"expense-policy","version":"v2","nightly_limit":650,"verdict":{"status":"over_limit"}}"#,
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
            "给 session_checks 表加索引（第 2 版迁移要先建好这张表）",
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
        expect_error(
            store.checks("reopen").await,
            |error| matches!(error, StoreError::Corrupt { seq: 10, .. }),
            "Corrupt { seq: 10, .. }",
            "序号 10 的内容损坏了，错误要说明是哪一条",
        );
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
        expect_error(
            store.append("missing", &[check]).await,
            |error| matches!(error, StoreError::SessionNotFound),
            "SessionNotFound",
            "会话 missing 不存在，调用者要能认出这个原因",
        );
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
        expect_error(
            store.append("batch", &[fresh.clone(), duplicate]).await,
            |error| matches!(error, StoreError::DuplicateSeq(2)),
            "DuplicateSeq(2)",
            "这一批的第二条用了已有的序号 2，调用者要知道是哪个序号冲突",
        );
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

        // 中间一条由数据库拒绝，写入前查重发现不了。
        // 触发器的文字里故意带上 UNIQUE 和 FOREIGN KEY：错误的种类要问数据库，不能从文字里猜。
        // grade_saved 留下每次真正提交过的插入：先提交再删掉的做法会露出痕迹。
        let mut conn = connect_existing(&path).await;
        for trigger in [
            "CREATE TABLE grade_saved (seq INTEGER NOT NULL)",
            "CREATE TRIGGER grade_trace AFTER INSERT ON session_checks
             BEGIN INSERT INTO grade_saved (seq) VALUES (NEW.seq); END",
            "CREATE TRIGGER grade_reject BEFORE INSERT ON session_checks
             WHEN NEW.seq = 77 BEGIN SELECT RAISE(ABORT, 'UNIQUE FOREIGN KEY'); END",
        ] {
            require(
                sqlx::query(trigger).execute(&mut conn).await,
                "准备拒绝序号 77 的触发器",
            );
        }
        let batch = [20, 77, 21].map(|seq| review(seq, "travel", "expense-policy", "v2", 650));
        expect_error(
            store.append("batch", &batch).await,
            |error| matches!(error, StoreError::Database(_)),
            "Database(..)",
            "写入序号 20、77、21，触发器拒绝了 77，这既不是会话不存在也不是序号冲突，不能从错误的文字里猜种类",
        );
        let left = require(
            sqlx::query_scalar::<_, i64>("SELECT seq FROM session_checks WHERE seq >= 20")
                .fetch_all(&mut conn)
                .await,
            "查询失败的批次留下了什么",
        );
        expect(
            left,
            Vec::new(),
            "写入序号 20、77、21，数据库拒绝了 77，前面写进去的没有一起撤销",
        );
        let saved = require(
            sqlx::query_scalar::<_, i64>("SELECT seq FROM grade_saved")
                .fetch_all(&mut conn)
                .await,
            "查询提交过的插入",
        );
        expect(
            saved,
            Vec::new(),
            "失败的批次里有记录提交过又被删掉，这段时间别的连接能读到它，进程此时退出它就留下了",
        );
        require(conn.close().await, "关闭检查批次的连接");
        store.close().await;
    });
}

#[test]
fn assign_next_seq() {
    runtime().block_on(async {
        let temp = require(tempfile::tempdir(), "创建测试目录");
        let path = temp.path().join("next.db");
        let store = open(&path).await;
        for id in ["queue", "other"] {
            require(store.create_session(id, "分配序号").await, "新建会话");
        }
        let entry = review(1, "travel", "expense-policy", "v1", 500);
        for seq in [1, 2] {
            expect(
                require(store.append_next("queue", &entry.check).await, "追加记录"),
                seq,
                "序号应当从 1 开始，每次加一",
            );
        }
        expect(
            require(store.append_next("other", &entry.check).await, "追加记录"),
            1,
            "两个会话各自编号，互不影响",
        );
        expect_error(
            store.append_next("missing", &entry.check).await,
            |error| matches!(error, StoreError::SessionNotFound),
            "SessionNotFound",
            "会话 missing 不存在，调用者要能认出这个原因",
        );

        // 另一个进程已经拿着写锁，还没提交。这时开始追加，要等它提交，再从新的末尾接着编。
        let mut other = connect_existing(&path).await;
        let payload = require(encode_check(&entry.check), "准备另一条连接写入的内容");
        for taken in [3, 5, 7] {
            let mut tx = require(other.begin_with("BEGIN IMMEDIATE").await, "取得写锁");
            let (result, held) = tokio::join!(store.append_next("queue", &entry.check), async {
                tokio::time::sleep(Duration::from_millis(250)).await;
                sqlx::query(
                    "INSERT INTO session_checks (session_id, seq, payload) VALUES ('queue', ?, ?)",
                )
                .bind(taken)
                .bind(&payload)
                .execute(&mut *tx)
                .await?;
                tx.commit().await
            });
            require(held, "另一条连接写入并提交");
            match result {
                Ok(seq) => expect(
                    seq,
                    taken + 1,
                    &format!("另一条连接先写入了序号 {taken}，这次应当接在它后面"),
                ),
                Err(error) => panic!(
                    "另一条连接拿着写锁 250 毫秒，这期间开始的追加失败了\n期望：等它提交，再分到序号 {}\n实际：返回 Err({error:?})",
                    taken + 1
                ),
            }
        }
        require(other.close().await, "关闭另一条连接");

        // 两个连接池各追加 6 条，一条不少，序号不重复。
        let second = open(&path).await;
        let mut tasks = tokio::task::JoinSet::new();
        for store in [store, second].map(std::sync::Arc::new) {
            for _ in 0..6 {
                let (store, check) = (store.clone(), entry.check.clone());
                tasks.spawn(async move { store.append_next("queue", &check).await });
            }
        }
        let mut seqs = Vec::new();
        for result in tasks.join_all().await {
            seqs.push(require(result, "两个连接池同时追加"));
        }
        seqs.sort_unstable();
        expect(
            seqs,
            (9..=20).collect(),
            "两个连接池各追加 6 条，序号应当连续且不重复",
        );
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
