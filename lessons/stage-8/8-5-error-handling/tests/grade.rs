use lesson_8_5_error_handling::{
    CheckError, CheckOutcome, InputError, PolicyError, check, parse_amount, parse_nights,
};
use std::error::Error;
use std::fmt::Debug;
use std::fs;
use std::io;
use std::num::ParseIntError;
use std::panic::{AssertUnwindSafe, catch_unwind};
use std::path::{Path, PathBuf};
use std::process::{Command, Output};
use std::str::Utf8Error;
use std::string::FromUtf8Error;
use std::sync::atomic::{AtomicUsize, Ordering};

const V1: &str = "travel/expense-policy@v1";
const V2: &str = "travel/expense-policy@v2";
static NEXT_DIR: AtomicUsize = AtomicUsize::new(0);

struct Policies(PathBuf);

impl Policies {
    fn new() -> Self {
        let id = NEXT_DIR.fetch_add(1, Ordering::Relaxed);
        let root = std::env::temp_dir().join(format!("mll-8-5-{}-{id}", std::process::id()));
        fs::create_dir(&root).expect("判题临时目录创建失败");
        fs::create_dir_all(root.join("travel/expense-policy")).expect("制度子目录创建失败");
        Self(root)
    }

    fn file(&self, name: &str) -> PathBuf {
        self.path().join("travel/expense-policy").join(name)
    }

    fn set(&self, file: &str, content: impl AsRef<[u8]>) {
        fs::write(self.file(file), content).expect("判题制度文件写入失败");
    }

    fn path(&self) -> &Path {
        &self.0
    }
}

impl Drop for Policies {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(self.path());
    }
}

fn observe<T>(context: &str, run: impl FnOnce() -> T) -> T {
    match catch_unwind(AssertUnwindSafe(run)) {
        Ok(value) => value,
        Err(_) => panic!("{context}\n期望：通过返回值提供结果\n实际：被测代码发生了 panic"),
    }
}

fn require(context: &str, expected: impl std::fmt::Display, actual: &impl Debug, matches: bool) {
    if !matches {
        panic!("{context}\n期望：{expected}\n实际：{actual:?}");
    }
}

fn parses_number(error: &InputError) -> bool {
    error
        .source()
        .is_some_and(|source| source.is::<ParseIntError>())
}

#[test]
fn validate_nights() {
    for (text, number) in [("1", 1), ("27", 27), ("365", 365)] {
        let result = observe("解析有效晚数时程序中断", || parse_nights(text));
        require(
            &format!("有效晚数 {text} 未返回原值"),
            format!("Ok({number})"),
            &result,
            matches!(result, Ok(value) if value == number),
        );
    }
    for text in ["两晚", "", "1.5", "-1", "4294967296"] {
        let result = observe("解析无效晚数时程序中断", || parse_nights(text));
        require(
            &format!("没有识别晚数 {text:?} 的格式错误"),
            "NightsNumber 并保留解析错误来源",
            &result,
            matches!(&result, Err(error @ InputError::NightsNumber(_)) if parses_number(error)),
        );
    }
    for text in ["0", "366"] {
        let result = observe("检查晚数范围时程序中断", || parse_nights(text));
        require(
            &format!("没有拒绝越界晚数 {text}"),
            "NightsRange",
            &result,
            matches!(result, Err(InputError::NightsRange)),
        );
    }
}

#[test]
fn validate_amount() {
    for (text, number) in [("0", 0), ("857", 857), ("1000000", 1_000_000)] {
        let result = observe("解析有效金额时程序中断", || parse_amount(text));
        require(
            &format!("有效金额 {text} 未返回原值"),
            format!("Ok({number})"),
            &result,
            matches!(result, Ok(value) if value == number),
        );
    }
    for text in ["1100元", "", "-1", "5.1", "4294967296"] {
        let result = observe("解析无效金额时程序中断", || parse_amount(text));
        require(
            &format!("没有识别金额 {text:?} 的格式错误"),
            "AmountNumber 并保留解析错误来源",
            &result,
            matches!(&result, Err(error @ InputError::AmountNumber(_)) if parses_number(error)),
        );
    }
    let result = observe("检查金额范围时程序中断", || {
        parse_amount("1000001")
    });
    require(
        "金额超过最高输入限额仍继续计算",
        "AmountRange",
        &result,
        matches!(result, Err(InputError::AmountRange)),
    );
}

#[test]
fn check_selected_policy() {
    let policies = Policies::new();
    policies.set("v1.txt", "500\n");
    policies.set("v2.txt", "650\n");
    for (policy, nights, amount, limit, eligible) in [
        (V1, "2", "1100", 1000, false),
        (V2, "2", "1100", 1300, true),
        (V2, "2", "1300", 1300, true),
        (V1, "4", "2100", 2000, false),
    ] {
        let result = observe("核对有效申请时程序中断", || {
            check(policies.path(), policy, nights, amount)
        });
        let expected = CheckOutcome { limit, eligible };
        require(
            &format!("{policy} 的 {nights} 晚 {amount} 元核对结果有误"),
            format!("Ok({expected:?})"),
            &result,
            result.as_ref().is_ok_and(|value| value == &expected),
        );
    }
    for (file, policy, raw, amount, limit) in [
        ("v1.txt", V1, "731\n", "2193", 2193),
        ("v2.txt", V2, " \t739 \r\n", "2217", 2217),
        ("v2.txt", V2, "1", "3", 3),
        ("v2.txt", V2, "100000", "300000", 300_000),
    ] {
        policies.set(file, raw);
        let result = observe("重新读取选中的版本时程序中断", || {
            check(policies.path(), policy, "3", amount)
        });
        require(
            &format!("{policy} 文件内容为 {raw:?} 时核对结果有误"),
            format!("3 晚上限 {limit} 元，等于上限可报销"),
            &result,
            result.as_ref().is_ok_and(|outcome| {
                *outcome
                    == CheckOutcome {
                        limit,
                        eligible: true,
                    }
            }),
        );
    }
}

fn expect_invalid_request(root: &Path) {
    for policy in [
        "finance/expense-policy@v2",
        "travel/expense-policy@v8",
        "v2",
    ] {
        let result = observe("验证制度身份时程序中断", || {
            check(root, policy, "2", "1100")
        });
        require(
            &format!("未拒绝未知制度 {policy}"),
            "CheckError::Input(UnknownPolicy)",
            &result,
            matches!(result, Err(CheckError::Input(InputError::UnknownPolicy))),
        );
    }

    let bad_nights = observe("校验晚数时程序中断", || check(root, V2, "0", "0"));
    let bad_amount = observe("校验金额时程序中断", || {
        check(root, V2, "1", "1000001")
    });
    require(
        "晚数无效时先读取了制度文件，或丢失了晚数错误",
        "CheckError::Input(NightsRange)，错误链含 InputError",
        &bad_nights,
        matches!(&bad_nights, Err(error @ CheckError::Input(InputError::NightsRange)) if
            error.source().is_some_and(|cause| cause.is::<InputError>())),
    );
    require(
        "金额无效时先读取了制度文件，或丢失了金额错误",
        "CheckError::Input(AmountRange)",
        &bad_amount,
        matches!(bad_amount, Err(CheckError::Input(InputError::AmountRange))),
    );
}

#[cfg(unix)]
fn expect_no_policy_read(policies: &Policies) {
    use std::process::Stdio;
    use std::time::{Duration, Instant};

    // 没有写端时，打开命名管道读取会等待。让子进程执行核对，以便超时后终止它。
    let fifo = Command::new("mkfifo")
        .args([policies.file("v1.txt"), policies.file("v2.txt")])
        .status()
        .expect("无法为判题创建命名管道");
    assert!(fifo.success(), "无法为判题创建命名管道");
    let mut child = Command::new(std::env::current_exe().expect("找不到判题进程"))
        .args(["--exact", "reject_invalid_request"])
        .env("MLL_8_5_FIFO_ROOT", policies.path())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .expect("无法启动输入校验检查");
    let started = Instant::now();
    while started.elapsed() < Duration::from_secs(2) {
        if let Some(status) = child.try_wait().expect("无法读取输入校验检查的退出状态")
        {
            require(
                "制度文件尚未就绪时，错误输入没有正常返回",
                "直接返回输入错误，跳过读取制度文件",
                &status,
                status.success(),
            );
            return;
        }
        std::thread::sleep(Duration::from_millis(10));
    }
    let _ = child.kill();
    child.wait().expect("无法回收超时的输入校验检查");
    panic!(
        "输入有误时核对卡在制度读取\n期望：先校验身份、晚数和金额，直接返回输入错误\n实际：2 秒内没有返回"
    );
}

#[test]
fn reject_invalid_request() {
    #[cfg(unix)]
    if let Some(root) = std::env::var_os("MLL_8_5_FIFO_ROOT") {
        expect_invalid_request(Path::new(&root));
        return;
    }
    let policies = Policies::new();
    expect_invalid_request(policies.path());
    #[cfg(unix)]
    expect_no_policy_read(&policies);
}

#[test]
fn preserve_io_error() {
    let policies = Policies::new();
    policies.set("v1.txt", "500\n");
    let path = policies.file("v2.txt");
    for (scenario, content) in [
        ("制度文件缺失", None),
        ("制度文件含无效 UTF-8", Some(b"650\xff".as_slice())),
    ] {
        if let Some(bytes) = content {
            policies.set("v2.txt", bytes);
        }
        let expected = fs::read_to_string(&path).expect_err("判题制度应读不到有效文本");
        let expected_diagnostic = expected.to_string();
        let expected_utf8_error = content.and_then(|bytes| std::str::from_utf8(bytes).err());
        let result = observe(&format!("{scenario}时程序中断"), || {
            check(policies.path(), V2, "2", "1100")
        });
        let matches_io = |error: &io::Error| {
            if error.kind() != expected.kind() || error.raw_os_error() != expected.raw_os_error() {
                return false;
            }
            if error.to_string() == expected_diagnostic {
                return true;
            }
            // 分开读取字节和解码时，也可以把具体的解码错误保存在 io::Error 中。
            expected_utf8_error.is_some_and(|expected| {
                error.get_ref().is_some_and(|cause| {
                    cause.downcast_ref::<Utf8Error>() == Some(&expected)
                        || cause
                            .downcast_ref::<FromUtf8Error>()
                            .is_some_and(|error| error.utf8_error() == expected)
                })
            })
        };
        let preserved = matches!(
            &result,
            Err(error @ CheckError::Policy(PolicyError::Read { path: actual, source }))
                if actual == &path
                    && matches_io(source)
                    && error.source().and_then(Error::source)
                        .and_then(|cause| cause.downcast_ref::<io::Error>())
                        .is_some_and(matches_io)
        );
        require(
            &format!("{scenario}时应通过读取错误报告路径和底层原因"),
            format!(
                "CheckError::Policy(Read)，路径为 {}，错误链保留读取诊断「{expected_diagnostic}」",
                path.display(),
            ),
            &result,
            preserved,
        );
    }
}

#[test]
fn reject_invalid_rate() {
    let policies = Policies::new();
    for raw in ["每晚 650", ""] {
        policies.set("v2.txt", raw);
        let result = observe("读取错误额度时程序中断", || {
            check(policies.path(), V2, "2", "0")
        });
        require(
            &format!("把额度内容 {raw:?} 当成有效制度"),
            "CheckError::Policy(RateNumber)，错误链包含整数解析错误",
            &result,
            matches!(&result, Err(error @ CheckError::Policy(PolicyError::RateNumber(_))) if
                error.source().and_then(Error::source).is_some_and(|cause| cause.is::<ParseIntError>())),
        );
    }
    for raw in ["0", "100001"] {
        policies.set("v2.txt", raw);
        let result = observe("读取越界额度时程序中断", || {
            check(policies.path(), V2, "2", "0")
        });
        require(
            &format!("把 {raw} 元当成了有效的每晚额度"),
            "CheckError::Policy(RateRange)",
            &result,
            matches!(result, Err(CheckError::Policy(PolicyError::RateRange))),
        );
    }
}

fn cli(policies: &Policies, args: &[&str]) -> (Option<i32>, String, String) {
    let Output {
        status,
        stdout,
        stderr,
    } = Command::new(env!("CARGO_BIN_EXE_lesson-8-5-error-handling"))
        .args(args)
        .arg(policies.path())
        .env("RUST_BACKTRACE", "0")
        .output()
        .expect("无法运行被测命令行工具");
    (
        status.code(),
        String::from_utf8_lossy(&stdout).into_owned(),
        String::from_utf8_lossy(&stderr).into_owned(),
    )
}

#[test]
fn cli_verdict() {
    let policies = Policies::new();
    policies.set("v1.txt", "500\n");
    policies.set("v2.txt", "650\n");
    for (policy, limit, verdict) in [(V1, "1000", "超出上限"), (V2, "1300", "可报销")] {
        let result = cli(&policies, &[policy, "2", "1100"]);
        require(
            "有效核对没有在标准输出报告结果",
            format!(
                "退出 0，标准输出包含制度={policy}、上限={limit}、结果={verdict}，标准错误为空"
            ),
            &result,
            result.0 == Some(0)
                && [
                    format!("制度={policy}"),
                    format!("上限={limit}"),
                    format!("结果={verdict}"),
                ]
                .iter()
                .all(|field| result.1.split_whitespace().any(|item| item == field))
                && result.2.trim().is_empty(),
        );
    }
}

#[test]
fn cli_input_error() {
    let policies = Policies::new();
    for (policy, nights, amount, field) in [
        (V2, "两晚", "1100", "晚数"),
        (V2, "2", "1100元", "金额"),
        ("finance/expense-policy@v2", "2", "1100", "制度"),
    ] {
        let result = cli(&policies, &[policy, nights, amount]);
        require(
            &format!("命令行没有提示修改{field}"),
            format!("退出 2，标准输出为空，标准错误含「输入错误」和「{field}」"),
            &result,
            result.0 == Some(2)
                && result.1.trim().is_empty()
                && result.2.contains("输入错误")
                && result.2.contains(field),
        );
    }
}

#[test]
fn cli_policy_error() {
    let policies = Policies::new();
    let path = policies.file("v2.txt");
    let cause = fs::read_to_string(&path).expect_err("判题制度文件应缺失");
    let diagnostics = [
        cause.to_string(),
        format!("{cause:?}"),
        format!("{cause:#?}"),
    ];
    let result = cli(&policies, &[V2, "2", "1100"]);
    require(
        "文件缺失时没有报告可供定位的系统错误",
        format!(
            "退出 1，标准输出为空，标准错误含「系统错误」、路径 {} 和「原因：{cause}」",
            path.display()
        ),
        &result,
        result.0 == Some(1)
            && result.1.trim().is_empty()
            && result.2.contains("系统错误")
            && result.2.contains(path.to_string_lossy().as_ref())
            && result.2.split_once("原因：").is_some_and(|(_, reason)| {
                diagnostics
                    .iter()
                    .any(|diagnostic| reason.contains(diagnostic))
            }),
    );
    policies.set("v2.txt", "每晚 650");
    let result = cli(&policies, &[V2, "2", "1100"]);
    require(
        "制度内容损坏时没有报告系统错误",
        "退出 1，标准输出为空，标准错误含「系统错误」和「额度」",
        &result,
        result.0 == Some(1)
            && result.1.trim().is_empty()
            && result.2.contains("系统错误")
            && result.2.contains("额度"),
    );
}
