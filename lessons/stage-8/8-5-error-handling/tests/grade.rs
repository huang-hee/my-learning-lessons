use lesson_8_5_error_handling::{
    CheckError, CheckOutcome, InputError, PolicyError, check, parse_amount, parse_nights,
};
use std::error::Error;
use std::fmt::Debug;
use std::fs;
use std::io;
use std::num::ParseIntError;
use std::panic::{AssertUnwindSafe, catch_unwind, set_hook, take_hook};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::str::Utf8Error;
use std::string::FromUtf8Error;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Mutex, MutexGuard, Once, PoisonError};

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

/// 学习者的代码 panic 时，记下位置和原文。判题自己的 panic 不记。
static CRASHES: Mutex<Vec<String>> = Mutex::new(Vec::new());

fn crashes() -> MutexGuard<'static, Vec<String>> {
    CRASHES.lock().unwrap_or_else(PoisonError::into_inner)
}

fn watch_crashes() {
    static HOOK: Once = Once::new();
    HOOK.call_once(|| {
        let previous = take_hook();
        set_hook(Box::new(move |info| {
            let file = info.location().map(|place| Path::new(place.file()));
            if file.is_some_and(|file| file.is_relative() && !file.starts_with("tests")) {
                let text = info.to_string();
                crashes().push(text.trim_start_matches("panicked at ").to_owned());
            }
            previous(info);
        }));
    });
    crashes().clear();
}

fn observe<T>(context: &str, run: impl FnOnce() -> T) -> T {
    watch_crashes();
    catch_unwind(AssertUnwindSafe(run)).unwrap_or_else(|_| {
        let crash = crashes().first().map_or_else(
            || "程序 panic 了，没有停在练习代码的某一行，可能停在标准库里".to_owned(),
            |crash| format!("程序 panic 了，停在\n{crash}"),
        );
        panic!("{context}\n期望：通过返回值交出结果，失败时返回 Err\n实际：{crash}")
    })
}

fn require(context: &str, expected: impl std::fmt::Display, actual: &impl Debug, matches: bool) {
    if !matches {
        panic!("{context}\n期望：{expected}\n实际：{actual:?}");
    }
}

/// 这段文本按 u32 解析时，标准库给出的错误。
fn number_error(text: &str) -> ParseIntError {
    text.parse::<u32>().expect_err("判题准备的文本应当解析失败")
}

/// 错误链上的一环：类型名加上它的提示文字。
fn link(error: &(dyn Error + 'static)) -> String {
    let name = if error.is::<CheckError>() {
        "CheckError"
    } else if error.is::<InputError>() {
        "InputError"
    } else if error.is::<PolicyError>() {
        "PolicyError"
    } else if error.is::<ParseIntError>() {
        "ParseIntError"
    } else if error.is::<io::Error>() {
        "io::Error"
    } else {
        "别的错误"
    };
    format!("{name}「{error}」")
}

/// 变体对、里面也装着原因，只是 source() 交出来的不对。把来源链逐层列出来对比，
/// 只打印错误值的话，期望和实际看上去一样。expected 只写必须有的前几层。
fn require_chain(context: &str, error: &(dyn Error + 'static), expected: &[String]) {
    let actual: Vec<String> = std::iter::successors(Some(error), |error| Error::source(*error))
        .take(expected.len() + 1)
        .map(link)
        .collect();
    let same = actual.iter().zip(expected).take_while(|(a, b)| a == b);
    let same = same.count();
    if same == expected.len() {
        return;
    }
    let name = |link: &str| link.split('「').next().unwrap_or_default().to_owned();
    let (owner, missing) = (name(&expected[same - 1]), name(&expected[same]));
    let reason = match actual.get(same) {
        None => format!("{owner} 的 source() 返回了 None"),
        Some(found) if expected[same..].contains(found) => {
            format!("{owner} 的 source() 跳过了 {missing}")
        }
        Some(_) => format!("{owner} 的 source() 交出的不是里面那个 {missing}"),
    };
    panic!(
        "{context}，变体选对了，错误来源链却不对：{reason}\n期望：从外往里依次是 {}\n实际：从外往里依次是 {}",
        expected.join(" → "),
        actual.join(" → ")
    );
}

/// CheckError 到内层，内层到 number 指的解析错误，两段都要接上。
fn require_links(context: &str, result: &Result<CheckOutcome, CheckError>, number: Option<&str>) {
    let Err(error) = result else {
        return;
    };
    let inner: &(dyn Error + 'static) = match error {
        CheckError::Input(inner) => inner,
        CheckError::Policy(inner) => inner,
    };
    let mut expected = vec![link(error), link(inner)];
    if let Some(text) = number.filter(|text| holds_number(inner, text)) {
        expected.push(link(&number_error(text)));
    }
    require_chain(context, error, &expected);
}

/// 变体里装着标准库给出的那个解析错误，不管 source() 有没有交出来。
fn holds_number(error: &dyn Error, text: &str) -> bool {
    format!("{error:?}").contains(&format!("{:?}", number_error(text)))
}

/// 直接原因就是标准库给出的那个解析错误，不是另外造的一个。
fn caused_by_number(error: &(dyn Error + 'static), text: &str) -> bool {
    error
        .source()
        .and_then(|source| source.downcast_ref::<ParseIntError>())
        == Some(&number_error(text))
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
        match &result {
            Err(error @ InputError::NightsNumber(_)) if holds_number(error, text) => {
                require_chain(
                    &format!("晚数 {text:?} 解析失败"),
                    error,
                    &[link(error), link(&number_error(text))],
                );
            }
            _ => {}
        }
        require(
            &format!("晚数 {text:?} 没有报告成保留原因的格式错误"),
            format!(
                "NightsNumber，并保留 parse 给出的原始错误 {:?}",
                number_error(text)
            ),
            &result,
            matches!(&result, Err(error @ InputError::NightsNumber(_)) if caused_by_number(error, text)),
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
        match &result {
            Err(error @ InputError::AmountNumber(_)) if holds_number(error, text) => {
                require_chain(
                    &format!("金额 {text:?} 解析失败"),
                    error,
                    &[link(error), link(&number_error(text))],
                );
            }
            _ => {}
        }
        require(
            &format!("金额 {text:?} 没有报告成保留原因的格式错误"),
            format!(
                "AmountNumber，并保留 parse 给出的原始错误 {:?}",
                number_error(text)
            ),
            &result,
            matches!(&result, Err(error @ InputError::AmountNumber(_)) if caused_by_number(error, text)),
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
        "travel/meal-policy@v2",
        "travel/expense-policy@v8",
        "travel/expense-policy@v10",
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

    for (nights, amount, wrong) in [("两晚", "1100", "两晚"), ("2", "1100元", "1100元")] {
        let result = observe("校验申请的数字格式时程序中断", || {
            check(root, V2, nights, amount)
        });
        let context = format!("晚数填 {nights:?}、金额填 {amount:?} 时");
        if matches!(
            &result,
            Err(CheckError::Input(
                InputError::NightsNumber(_) | InputError::AmountNumber(_)
            ))
        ) {
            require_links(&context, &result, Some(wrong));
        }
        let kept = match &result {
            Err(CheckError::Input(error @ InputError::NightsNumber(_))) => {
                wrong == nights && caused_by_number(error, wrong)
            }
            Err(CheckError::Input(error @ InputError::AmountNumber(_))) => {
                wrong == amount && caused_by_number(error, wrong)
            }
            _ => false,
        };
        require(
            &format!("{context}，核对没有交出 {wrong:?} 的格式错误"),
            "CheckError::Input 里是对应字段的 Number 变体，带着 parse 给出的原始错误",
            &result,
            kept,
        );
    }

    let result = observe("校验晚数时程序中断", || check(root, V2, "0", "0"));
    require(
        "晚数填 0 时，没有直接交出晚数的范围错误",
        "CheckError::Input(NightsRange)，这时还没有读制度文件",
        &result,
        matches!(result, Err(CheckError::Input(InputError::NightsRange))),
    );
    require_links("晚数填 0 时", &result, None);

    let result = observe("校验金额时程序中断", || {
        check(root, V2, "1", "1000001")
    });
    require(
        "金额填 1000001 时，没有直接交出金额的范围错误",
        "CheckError::Input(AmountRange)，这时还没有读制度文件",
        &result,
        matches!(result, Err(CheckError::Input(InputError::AmountRange))),
    );
    require_links("金额填 1000001 时", &result, None);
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
        let result = observe(&format!("{scenario}，核对时程序中断"), || {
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
        let kept = matches!(
            &result,
            Err(CheckError::Policy(PolicyError::Read { path: actual, source }))
                if actual == &path && matches_io(source)
        );
        let context = format!("{scenario}时");
        match &result {
            Err(error @ CheckError::Policy(inner @ PolicyError::Read { source, .. })) if kept => {
                require_chain(&context, error, &[link(error), link(inner), link(source)]);
            }
            _ => {}
        }
        let traced = result.as_ref().is_err_and(|error| {
            error
                .source()
                .and_then(Error::source)
                .and_then(|cause| cause.downcast_ref::<io::Error>())
                .is_some_and(matches_io)
        });
        require(
            &format!("{context}，应通过读取错误报告路径和底层原因"),
            format!(
                "CheckError::Policy(Read)，路径为 {}，错误链保留读取诊断「{expected_diagnostic}」",
                path.display(),
            ),
            &result,
            kept && traced,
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
        if matches!(&result, Err(CheckError::Policy(PolicyError::RateNumber(_)))) {
            require_links(&format!("额度内容是 {raw:?} 时"), &result, Some(raw));
        }
        require(
            &format!("额度内容 {raw:?} 没有报告成保留原因的格式错误"),
            format!(
                "CheckError::Policy(RateNumber)，错误链包含 parse 给出的原始错误 {:?}",
                number_error(raw)
            ),
            &result,
            matches!(&result, Err(error @ CheckError::Policy(PolicyError::RateNumber(_))) if
                error.source().is_some_and(|cause| caused_by_number(cause, raw))),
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

struct Printed {
    code: Option<i32>,
    stdout: String,
    stderr: String,
}

impl Debug for Printed {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        // 多行时逐行缩进，和判题自己的 panic 说明区分开。
        let shown = |text: &str| match text.trim() {
            "" => "（空）".to_owned(),
            text if text.contains('\n') => format!("\n  {}", text.replace('\n', "\n  ")),
            text => text.to_owned(),
        };
        match self.code {
            Some(code) => writeln!(f, "退出码 {code}")?,
            None => writeln!(f, "没有退出码，程序被系统终止")?,
        }
        writeln!(f, "标准输出：{}", shown(&self.stdout))?;
        write!(f, "标准错误：{}", shown(&self.stderr))
    }
}

fn cli(policies: &Policies, args: &[&str]) -> Printed {
    let output = Command::new(env!("CARGO_BIN_EXE_lesson-8-5-error-handling"))
        .args(args)
        .arg(policies.path())
        .env("RUST_BACKTRACE", "0")
        .output()
        .expect("无法运行被测命令行工具");
    Printed {
        code: output.status.code(),
        stdout: String::from_utf8_lossy(&output.stdout).into_owned(),
        stderr: String::from_utf8_lossy(&output.stderr).into_owned(),
    }
}

#[test]
fn cli_verdict() {
    let policies = Policies::new();
    policies.set("v1.txt", "731\n");
    policies.set("v2.txt", "739\n");
    for (policy, nights, amount, limit, verdict) in [
        (V1, "3", "2200", "2193", "超出上限"),
        (V2, "3", "2200", "2217", "可报销"),
        (V2, "1", "740", "739", "超出上限"),
    ] {
        let result = cli(&policies, &[policy, nights, amount]);
        require(
            &format!("{policy} 的 {nights} 晚 {amount} 元，没有在标准输出报告正确结果"),
            format!(
                "退出 0，标准输出包含制度={policy}、上限={limit}、结果={verdict}，标准错误为空"
            ),
            &result,
            result.code == Some(0)
                && [
                    format!("制度={policy}"),
                    format!("上限={limit}"),
                    format!("结果={verdict}"),
                ]
                .iter()
                .all(|field| result.stdout.split_whitespace().any(|item| item == field))
                && result.stderr.trim().is_empty(),
        );
    }
}

#[test]
fn cli_input_error() {
    let policies = Policies::new();
    let mut hints: Vec<(String, String)> = Vec::new();
    for (policy, nights, amount, field) in [
        (V2, "两晚", "1100", "晚数"),
        (V2, "366", "1100", "晚数"),
        (V2, "2", "1100元", "金额"),
        (V2, "2", "1000001", "金额"),
        ("finance/expense-policy@v2", "2", "1100", "制度"),
    ] {
        let result = cli(&policies, &[policy, nights, amount]);
        let input = format!("{policy} {nights} {amount}");
        require(
            &format!("输入 {input} 时，命令行没有提示修改{field}"),
            format!("退出 2，标准输出为空，标准错误含「输入错误」和「{field}」"),
            &result,
            result.code == Some(2)
                && result.stdout.trim().is_empty()
                && result.stderr.contains("输入错误")
                && result.stderr.contains(field),
        );
        if let Some((other, _)) = hints.iter().find(|(_, hint)| *hint == result.stderr) {
            panic!(
                "两种不同的输入错误给出了一样的提示，申请人看不出该改哪里\n期望：{other} 和 {input} 的提示不同\n实际：两次都是 {:?}",
                result.stderr
            );
        }
        hints.push((input, result.stderr));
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
        result.code == Some(1)
            && result.stdout.trim().is_empty()
            && result.stderr.contains("系统错误")
            && result.stderr.contains(path.to_string_lossy().as_ref())
            && result
                .stderr
                .split_once("原因：")
                .is_some_and(|(_, reason)| {
                    diagnostics
                        .iter()
                        .any(|diagnostic| reason.contains(diagnostic))
                }),
    );
    for (raw, reason) in [("每晚 650", Some(number_error("每晚 650"))), ("0", None)] {
        policies.set("v2.txt", raw);
        let result = cli(&policies, &[V2, "2", "1100"]);
        let wanted = match &reason {
            Some(cause) => format!("以及「原因：{cause}」"),
            None => "这种错误没有更底层的原因，不显示空的「原因：」".to_owned(),
        };
        let reason_shown = match &reason {
            Some(cause) => result.stderr.split_once("原因：").is_some_and(|(_, text)| {
                text.contains(&cause.to_string()) || text.contains(&format!("{:?}", cause.kind()))
            }),
            None => result.stderr.split_once("原因").is_none_or(|(_, text)| {
                !["", "None", "无"].contains(&text.trim_matches([':', '：', ' ', '\r', '\n']))
            }),
        };
        require(
            &format!("制度文件内容是 {raw:?} 时，没有报告可供定位的系统错误"),
            format!("退出 1，标准输出为空，标准错误含「系统错误」和「额度」，{wanted}"),
            &result,
            result.code == Some(1)
                && result.stdout.trim().is_empty()
                && result.stderr.contains("系统错误")
                && result.stderr.contains("额度")
                && reason_shown,
        );
    }
}
