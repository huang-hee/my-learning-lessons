use std::ffi::OsString;
use std::fmt::{Debug, Write};
use std::fs;
use std::panic::{set_hook, take_hook};
use std::path::{Path, PathBuf};
use std::process::{Command, Output};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Mutex, MutexGuard, Once, OnceLock, PoisonError};

const SUMMARY: [&str; 3] = [
    "travel/expense-policy v1：500 元/晚",
    "travel/expense-policy v2：650 元/晚",
    "finance/expense-policy v1：420 元/晚",
];
const DETAILS: &str = "核对依据：travel/expense-policy v2，住宿上限 650 元/晚";
static NEXT_BUILD: AtomicUsize = AtomicUsize::new(0);

type LimitCase = (&'static str, &'static str, u32, Option<u32>);
const TRAVEL: [LimitCase; 2] = [
    ("travel", "expense-policy", 1, Some(500)),
    ("travel", "expense-policy", 2, Some(650)),
];
const FINANCE: [LimitCase; 1] = [("finance", "expense-policy", 1, Some(420))];
const UNKNOWN: [LimitCase; 4] = [
    ("hr", "expense-policy", 1, None),
    ("travel", "meal-policy", 1, None),
    ("travel", "expense-policy", 3, None),
    ("finance", "expense-policy", 2, None),
];

#[test]
fn uses_the_requested_travel_version() {
    TRAVEL.into_iter().for_each(check_limit);
}

#[test]
fn keeps_same_named_documents_separate() {
    FINANCE.into_iter().for_each(check_limit);
}

#[test]
fn rejects_unknown_policy_identity() {
    UNKNOWN.into_iter().for_each(check_limit);
}

#[test]
fn builds_a_workspace_library() {
    let build = Build::new();
    let output = build.cargo(root(), &["check", "--locked", "-p", "policy-core", "--lib"]);
    expect_success(
        &output,
        "工作区根目录无法单独检查制度库。",
        "cargo check --locked -p policy-core --lib 成功",
    );
    // 排除「能当作依赖编译，但被排除在工作区成员之外」的工程。
    let output = build.cargo(root(), &["check", "--locked", "--workspace"]);
    expect_success(&output, "构建工作区失败。", "能检查全部工作区成员");
    let output = build.cargo(
        root(),
        &[
            "check",
            "--locked",
            "--workspace",
            "--exclude",
            "policy-core",
        ],
    );
    if !output.status.success()
        || String::from_utf8_lossy(&output.stderr).contains("warning: excluded package")
    {
        fail(
            "Cargo 无法从工作区成员中排除 policy-core。",
            "policy-core 是工作区成员，--exclude 能识别它",
            String::from_utf8_lossy(&output.stderr),
        );
    }
}

const SAMPLES_ARE_PUBLIC: &str =
    "样本数据对外公开了。请把 fixtures 声明成私有模块，lookup 写成 pub(crate)，不从库根转出。";

#[test]
fn keeps_the_policy_module_private() {
    let build = Build::new();
    // 用退出码报告不一致。读者看不到这段调用方代码，不能让他去找它的行号。
    let mut source = String::from(
        "use policy_core::nightly_limit;\n\
         fn main() {\nlet mut wrong = false;\n\
         let mut check = |library: &str, document: &str, version: u32, expected: Option<u32>| {\n\
         let actual = nightly_limit(library, document, version);\n\
         if actual != expected {\n\
         wrong = true;\n\
         eprintln!(\"查询 {library}/{document} v{version} 得到 {actual:?}，应为 {expected:?}\");\n\
         }\n};\n",
    );
    for (library, document, version, expected) in TRAVEL.into_iter().chain(FINANCE).chain(UNKNOWN) {
        writeln!(
            source,
            "check({library:?}, {document:?}, {version}, {expected:?});"
        )
        .expect("写入 String 不会失败");
    }
    source.push_str("if wrong { std::process::exit(1); }\n}\n");
    let public = build.write_probe("pub-api", RootDependency::Absent, &source);
    expect_success(
        &build.cargo(&public, &["run", "--quiet"]),
        "直接使用制度库的调用方未通过查询检查。请检查 policy_core 根路径的导出和查询结果。",
        "从 policy_core::nightly_limit 查到差旅 500、650 元和财务 420 元，找不到时返回 None",
    );
    let internal = build.probe(
        "private-api",
        RootDependency::Absent,
        "use policy_core::policy::nightly_limit;\nfn main() { let _ = nightly_limit; }",
    );
    expect_hidden(
        &internal,
        "policy_core::policy::nightly_limit",
        "请检查 policy 模块的可见性，查询入口应从库根导出。",
    );
    let samples = build.probe(
        "private-samples",
        RootDependency::Absent,
        "use policy_core::fixtures::lookup;\nfn main() { let _ = lookup; }",
    );
    expect_hidden(
        &samples,
        "policy_core::fixtures::lookup",
        SAMPLES_ARE_PUBLIC,
    );
    // lookup 也可能从库根转出，或者放在另一个名字的公开模块里
    let library = io(fs::read_to_string(
        root().join("crates/policy-core/src/lib.rs"),
    ));
    let modules = library.lines().filter_map(|line| {
        let name = line.trim().strip_prefix("pub mod ")?;
        let end = name.find(|c: char| !c.is_alphanumeric() && c != '_')?;
        Some(format!("policy_core::{}::lookup", &name[..end]))
    });
    for path in modules.chain(["policy_core::lookup".to_owned()]) {
        let source = format!("use {path};\nfn main() {{ let _ = lookup; }}");
        let output = build.probe("private-samples", RootDependency::Absent, &source);
        expect_hidden(&output, &path, SAMPLES_ARE_PUBLIC);
    }
}

#[test]
fn hides_details_by_default() {
    let output = run(Command::new(env!("CARGO_BIN_EXE_expense-cli")).current_dir(root()));
    expect_lines(&output, &SUMMARY);
    let build = Build::new();
    let source = "use policy_core::explain_limit;\nfn main() { let _ = explain_limit; }";
    let direct = build.probe("no-details", RootDependency::Absent, source);
    expect_hidden(
        &direct,
        "policy_core::explain_limit",
        "直接依赖制度库时，请检查详情函数的编译条件和库的默认特性。",
    );
    let through_root = build.probe("default-root", RootDependency::Default, source);
    expect_hidden(
        &through_root,
        "policy_core::explain_limit",
        "同时依赖根包和制度库时，请检查根包是否在默认构建中开启了制度库的 details。",
    );
}

#[test]
fn forwards_the_details_feature() {
    let build = Build::new();
    let output = build.cargo(
        root(),
        &["run", "--locked", "--quiet", "--features", "details"],
    );
    expect_success(
        &output,
        "打开 details 后命令行运行失败。请检查根包的 details 是否转发到 policy-core/details。",
        "cargo run --locked --quiet --features details 成功",
    );
    expect_lines(&output, &[SUMMARY[0], SUMMARY[1], SUMMARY[2], DETAILS]);

    // 只从根包打开开关，对 policy-core 的依赖没有自行请求该特性。
    let use_details = r#"
fn main() {
    let known = policy_core::explain_limit("finance", "expense-policy", 1);
    let unknown = policy_core::explain_limit("unknown", "expense-policy", 1);
    let expected = "核对依据：finance/expense-policy v1，住宿上限 420 元/晚";
    if known.as_deref() != Some(expected) || unknown.is_some() {
        eprintln!("查询财务库 v1 得到 {known:?}，查询未知制度得到 {unknown:?}");
        std::process::exit(1);
    }
}
"#;
    let probe = build.write_probe("with-details", RootDependency::Details, use_details);
    let output = build.cargo(&probe, &["run", "--quiet"]);
    expect_success(
        &output,
        "根包打开 details 后，外部调用方没有拿到正确的制度依据。",
        "查询财务库 v1 得到 Some(\"核对依据：finance/expense-policy v1，住宿上限 420 元/晚\")，查询未知制度得到 None",
    );
}

#[test]
fn adds_json_output_on_request() {
    let build = Build::new();
    let third_party = build.third_party(&[]);
    if !third_party.is_empty() {
        fail(
            "没有开启任何特性，默认构建也带上了第三方包。请检查依赖有没有写 optional = true，特性有没有放进 default。",
            "cargo tree 里只有 expense-cli 和 policy-core",
            third_party.join("、"),
        );
    }
    if build.third_party(&["--features", "json"]).is_empty() {
        fail(
            "json 特性没有打开第三方包。这一步要用现成的包生成 JSON，不自己拼字符串。",
            "根包有一个来自 crates.io 的可选依赖，json 特性里用 dep:包名 打开它",
            "cargo tree --features json 里没有第三方包",
        );
    }
    let unused = build.unused_json_dependencies();
    if !unused.is_empty() {
        fail(
            "json 特性打开的包，代码里没有用到。这一步要用它生成 JSON，不自己拼字符串。",
            "src/main.rs 或 src/lib.rs 用到打开的包",
            format!("没有用到 {}", unused.join("、")),
        );
    }

    let args = ["run", "--locked", "--quiet", "--features", "json"];
    let output = build.cargo(root(), &args);
    expect_success(
        &output,
        "开启 json 特性后编译或运行失败。请检查 [features] 里有没有 json，它有没有打开可选依赖。",
        "cargo run --locked --features json 成功",
    );
    expect_lines(&output, &SUMMARY);

    let output = build.cargo(root(), &[&args[..], &["--", "--json"]].concat());
    expect_success(
        &output,
        "加上 --json 后运行失败。",
        "命令正常退出并输出 JSON",
    );
    let actual = String::from_utf8_lossy(&output.stdout);
    let compact: String = actual.chars().filter(|c| !c.is_whitespace()).collect();
    let rows: Vec<&str> = compact.split('}').filter(|row| row.contains('{')).collect();
    let complete = rows.len() == 3
        && TRAVEL.into_iter().chain(FINANCE).zip(&rows).all(
            |((library, document, version, limit), row)| {
                [
                    format!("\"library\":\"{library}\""),
                    format!("\"document\":\"{document}\""),
                    format!("\"version\":{version}"),
                    format!("\"nightly_limit\":{}", limit.unwrap_or_default()),
                ]
                .iter()
                .all(|field| row.contains(field))
            },
        );
    if !complete || !compact.starts_with('[') || !compact.ends_with(']') {
        fail(
            "--json 的输出不符合约定。",
            "一个 JSON 数组，按差旅 v1、差旅 v2、财务 v1 的顺序，每项有 library、document、version、nightly_limit",
            actual.trim(),
        );
    }
}

/// 后面的检查都离线运行。锁文件里有第三方包、本机又没下载过时，先下载一次。
fn fetch_locked_packages() {
    static FETCHED: OnceLock<Result<(), String>> = OnceLock::new();
    let fetched = FETCHED.get_or_init(|| {
        let lock = fs::read_to_string(root().join("Cargo.lock")).unwrap_or_default();
        if !lock.contains("source = ") {
            return Ok(());
        }
        let executable = std::env::var_os("CARGO").unwrap_or_else(|| OsString::from("cargo"));
        let fetch = |extra: &[&str]| {
            run(Command::new(&executable)
                .current_dir(root())
                .args(["fetch", "--locked", "--color", "never"])
                .args(extra))
        };
        if fetch(&["--offline"]).status.success() {
            return Ok(());
        }
        let output = fetch(&[]);
        match output.status.success() {
            true => Ok(()),
            false => Err(String::from_utf8_lossy(&output.stderr).into_owned()),
        }
    });
    if let Err(reason) = fetched {
        fail(
            "Cargo.lock 里的第三方包还没下载到本机。请在练习目录联网执行一次 cargo fetch --locked。",
            "锁文件里的包都能取到",
            reason,
        );
    }
}

fn root() -> &'static Path {
    Path::new(env!("CARGO_MANIFEST_DIR"))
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

fn check_limit((library, document, version, expected): LimitCase) {
    watch_crashes();
    let actual =
        std::panic::catch_unwind(|| expense_cli::nightly_limit(library, document, version));
    if !matches!(actual, Ok(value) if value == expected) {
        let description = format!("查询 {library}/{document} v{version} 未得到正确的限额。");
        let actual = actual
            .map(|value| format!("{value:?}"))
            .unwrap_or_else(|_| {
                let place = crashes().first().cloned();
                format!("查询时 panic 了\n{}", place.unwrap_or_default())
            });
        fail(&description, format!("{expected:?}"), actual);
    }
}

fn fail(description: &str, expected: impl std::fmt::Display, actual: impl std::fmt::Display) -> ! {
    panic!("{description}\n期望：{expected}\n实际：{actual}");
}

fn run(command: &mut Command) -> Output {
    command
        .output()
        .unwrap_or_else(|err| fail("无法启动命令。", "本机能运行 Cargo 和课程程序", err))
}

/// 单独启动的程序在错误输出里报告 panic。改写成「哪一行、说了什么」，路径从练习目录算起。
fn readable(stderr: &str) -> String {
    let here = format!("{}{}", root().display(), std::path::MAIN_SEPARATOR);
    let lines: Vec<String> = stderr
        .lines()
        .filter(|line| !line.starts_with("note: run with `RUST_BACKTRACE"))
        .map(|line| match line.split_once(" panicked at ") {
            Some((thread, place)) if thread.starts_with("thread ") => {
                format!("程序 panic 了\n{place}")
            }
            _ => line.to_owned(),
        })
        .collect();
    lines.join("\n").replace(&here, "").trim().to_owned()
}

fn expect_success(output: &Output, description: &str, expected: &str) {
    if !output.status.success() {
        fail(
            description,
            expected,
            readable(&String::from_utf8_lossy(&output.stderr)),
        );
    }
}

fn expect_lines(output: &Output, expected: &[&str]) {
    expect_success(output, "命令行示例运行失败。", "命令正常退出并输出制度限额");
    let actual = String::from_utf8_lossy(&output.stdout);
    if !actual.lines().eq(expected.iter().copied()) {
        fail(
            "命令行输出的制度限额或详情不符合约定。",
            format_args!("\n{}", expected.join("\n")),
            format_args!("\n{actual}"),
        );
    }
}

fn expect_hidden(output: &Output, path: &str, description: &str) {
    let stderr = String::from_utf8_lossy(&output.stderr);
    let missing_import = (stderr.contains("[E0603]") || stderr.contains("[E0432]"))
        && stderr.contains(&format!("use {path}"));
    if output.status.success() || !missing_import {
        let actual = if output.status.success() {
            "外部导入编译成功".into()
        } else {
            stderr
        };
        fail(
            description,
            format!("外部导入 {path} 时，编译器报告私有项或找不到该项"),
            actual,
        );
    }
}

enum RootDependency {
    Absent,
    Default,
    Details,
}

struct Build {
    temp: PathBuf,
}

impl Build {
    fn new() -> Self {
        fetch_locked_packages();
        let id = NEXT_BUILD.fetch_add(1, Ordering::Relaxed);
        let temp = std::env::temp_dir().join(format!("expense-grade-{}-{id}", std::process::id()));
        io(fs::create_dir(&temp));
        Self { temp }
    }

    fn cargo(&self, cwd: &Path, args: &[&str]) -> Output {
        let executable = std::env::var_os("CARGO").unwrap_or_else(|| OsString::from("cargo"));
        // 使用独立 target，避免子 Cargo 与正在执行本判题的父 Cargo 共用构建锁。
        // 用环境变量而不是参数，后面带着 -- 的命令也能用
        run(Command::new(executable)
            .current_dir(cwd)
            .args(args)
            .env("CARGO_NET_OFFLINE", "true")
            .env("CARGO_TERM_COLOR", "never")
            .env("CARGO_TARGET_DIR", self.temp.join("target"))
            .env("CARGO_BUILD_BUILD_DIR", self.temp.join("target"))
            .env("CARGO_TERM_VERBOSE", "false")
            // 警告和要检查的内容无关，留着会盖住真正的原因
            .env("RUSTFLAGS", "-Awarnings"))
    }

    /// 根包用到的第三方包。本地包后面写着路径，注册表里的包没有。
    fn third_party(&self, extra: &[&str]) -> Vec<String> {
        let mut packages = self.dependencies(extra);
        packages.retain(|package| !package.ends_with(')'));
        packages
    }

    /// json 特性打开的包，如果根包的库和命令行一个都没用到，返回它们在代码里的名字。
    fn unused_json_dependencies(&self) -> Vec<String> {
        let direct = |extra: &[&str]| {
            self.dependencies(&[extra, &["--depth", "1"]].concat())
                .len()
        };
        let opened = direct(&["--features", "json"]) - direct(&[]);
        let unused = |target: &[&str]| -> Vec<String> {
            let command = ["rustc", "--locked", "--quiet", "--features", "json"];
            let lint = ["--", "-Dunused-crate-dependencies"];
            let output = self.cargo(root(), &[&command[..], target, &lint].concat());
            String::from_utf8_lossy(&output.stderr)
                .lines()
                .filter_map(|line| {
                    line.split_once("extern crate `")?
                        .1
                        .split_once("` is unused")
                })
                .map(|(name, _)| name.to_owned())
                .collect()
        };
        let in_library = unused(&["--lib"]);
        let mut both = unused(&["--bin", "expense-cli"]);
        both.retain(|name| in_library.contains(name));
        if both.len() < opened {
            both.clear();
        }
        both
    }

    fn dependencies(&self, extra: &[&str]) -> Vec<String> {
        let args = ["tree", "--locked", "-e", "normal", "--prefix", "none"];
        let output = self.cargo(root(), &[&args[..], extra].concat());
        expect_success(
            &output,
            "无法列出依赖。请检查 [features] 里有没有 json。",
            "cargo tree 成功",
        );
        String::from_utf8_lossy(&output.stdout)
            .lines()
            .map(|line| {
                line.trim_end_matches(" (*)")
                    .trim_end_matches(" (proc-macro)")
            })
            .filter(|line| !line.is_empty())
            .map(str::to_owned)
            .collect()
    }

    fn write_probe(&self, name: &str, root_dependency: RootDependency, source: &str) -> PathBuf {
        let dir = self.temp.join(name);
        io(fs::create_dir_all(dir.join("src")));
        let member = root().join("crates/policy-core");
        let mut manifest = format!(
            "[package]\nname = \"{name}\"\nversion = \"0.1.0\"\nedition = \"2024\"\n\n\
             [workspace]\n\n[dependencies]\npolicy-core = {{ path = {} }}\n",
            toml_path(&member)
        );
        let root_features = match root_dependency {
            RootDependency::Absent => None,
            RootDependency::Default => Some(""),
            RootDependency::Details => Some(", features = [\"details\"]"),
        };
        if let Some(features) = root_features {
            manifest.push_str(&format!(
                "expense-cli = {{ path = {}{features} }}\n",
                toml_path(root())
            ));
        }
        io(fs::write(dir.join("Cargo.toml"), manifest));
        io(fs::write(dir.join("src/main.rs"), source));
        dir
    }

    fn probe(&self, name: &str, root: RootDependency, source: &str) -> Output {
        let dir = self.write_probe(name, root, source);
        self.cargo(&dir, &["check"])
    }
}

impl Drop for Build {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.temp);
    }
}

fn io<T>(result: Result<T, impl Debug>) -> T {
    result.unwrap_or_else(|err| {
        fail(
            "无法准备独立的 Cargo 检查目录。",
            "系统临时目录可写",
            format!("{err:?}"),
        )
    })
}

fn toml_path(path: &Path) -> String {
    let escaped = path
        .to_string_lossy()
        .escape_debug()
        .to_string()
        .replace("\\'", "'");
    format!("\"{escaped}\"")
}
