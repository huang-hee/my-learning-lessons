use std::ffi::OsString;
use std::fmt::{Debug, Write};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Command, Output};
use std::sync::atomic::{AtomicUsize, Ordering};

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

#[test]
fn keeps_the_policy_module_private() {
    let build = Build::new();
    let mut source = String::from("use policy_core::nightly_limit;\nfn main() {\n");
    for (library, document, version, expected) in TRAVEL.into_iter().chain(FINANCE).chain(UNKNOWN) {
        writeln!(
            source,
            "assert_eq!(nightly_limit({library:?}, {document:?}, {version}), {expected:?}, \
             \"查询 {library}/{document} v{version}\");"
        )
        .expect("写入 String 不会失败");
    }
    source.push_str("}\n");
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
    let value = policy_core::explain_limit("finance", "expense-policy", 1);
    assert_eq!(
        value.as_deref(),
        Some("核对依据：finance/expense-policy v1，住宿上限 420 元/晚")
    );
    assert!(policy_core::explain_limit("unknown", "expense-policy", 1).is_none());
}
"#;
    let probe = build.write_probe("with-details", RootDependency::Details, use_details);
    let output = build.cargo(&probe, &["run", "--quiet"]);
    expect_success(
        &output,
        "根包打开 details 后，外部调用方没有拿到正确的制度依据。",
        "查询财务库 v1 得到 420 元的依据，未知制度返回 None",
    );
}

fn root() -> &'static Path {
    Path::new(env!("CARGO_MANIFEST_DIR"))
}

fn check_limit((library, document, version, expected): LimitCase) {
    let actual =
        std::panic::catch_unwind(|| expense_cli::nightly_limit(library, document, version));
    if !matches!(actual, Ok(value) if value == expected) {
        let description = format!("查询 {library}/{document} v{version} 未得到正确的限额。");
        let actual = actual
            .map(|value| format!("{value:?}"))
            .unwrap_or_else(|_| "查询发生 panic".into());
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

fn expect_success(output: &Output, description: &str, expected: &str) {
    if !output.status.success() {
        fail(
            description,
            expected,
            String::from_utf8_lossy(&output.stderr),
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
        let id = NEXT_BUILD.fetch_add(1, Ordering::Relaxed);
        let temp = std::env::temp_dir().join(format!("expense-grade-{}-{id}", std::process::id()));
        io(fs::create_dir(&temp));
        Self { temp }
    }

    fn cargo(&self, cwd: &Path, args: &[&str]) -> Output {
        let executable = std::env::var_os("CARGO").unwrap_or_else(|| OsString::from("cargo"));
        // 使用独立 target，避免子 Cargo 与正在执行本判题的父 Cargo 共用构建锁。
        run(Command::new(executable)
            .current_dir(cwd)
            .args(args)
            .args(["--offline", "--color", "never", "--target-dir"])
            .arg(self.temp.join("target"))
            .env("CARGO_TERM_VERBOSE", "false"))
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
