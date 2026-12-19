use std::env;
use std::fs::{self, File};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

struct TempDir(PathBuf);

impl TempDir {
    fn new(case: &str) -> Self {
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_nanos();
        let path = env::temp_dir().join(format!("mll-8-2-{case}-{}-{now}", std::process::id()));
        setup(fs::create_dir(&path), "创建临时编译目录");
        Self(path)
    }
}

impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn setup<T>(result: std::io::Result<T>, purpose: &str) -> T {
    result.unwrap_or_else(|error| panic!("判题准备失败：{purpose}\n期望：准备成功\n实际：{error}"))
}

fn compile(file: &str, binary: &Path) {
    let root = env!("CARGO_MANIFEST_DIR");
    let source = format!("exercises/{file}.rs");
    let rustc = env::var_os("RUSTC").unwrap_or_else(|| "rustc".into());
    let compiled = setup(
        Command::new(rustc)
            .current_dir(root)
            .args(["--edition=2024", "--color", "never", &source, "-o"])
            .arg(binary)
            .output(),
        "启动 rustc，请检查 Rust 工具链是否可用",
    );
    assert!(
        compiled.status.success(),
        "{source} 编译失败，按诊断中的位置核对类型和所有权\n期望：该练习独立编译成功\n实际：\n{}",
        String::from_utf8_lossy(&compiled.stderr).trim()
    );
}

fn run(binary: &Path, temp: &Path, input: &str, expected: &str) -> String {
    let stdout_path = temp.join("stdout");
    let stderr_path = temp.join("stderr");
    let stdout = setup(File::create(&stdout_path), "打开程序输出文件");
    let stderr = setup(File::create(&stderr_path), "打开程序诊断文件");
    let mut child = setup(
        Command::new(binary)
            .current_dir(temp)
            .arg(input)
            .stdout(stdout)
            .stderr(stderr)
            .spawn(),
        "启动编译出的练习程序",
    );

    let deadline = Instant::now() + Duration::from_secs(3);
    loop {
        if let Some(status) = setup(child.try_wait(), "读取练习程序退出状态") {
            assert!(
                status.success(),
                "输入 {input:?} 时，练习程序运行失败\n期望：正常退出并输出 {expected:?}\n实际：{status}\n{}",
                setup(fs::read_to_string(stderr_path), "读取练习程序诊断").trim()
            );
            return setup(fs::read_to_string(stdout_path), "读取练习程序输出");
        }
        if Instant::now() >= deadline {
            let _ = child.kill();
            let _ = child.wait();
            panic!(
                "输入 {input:?} 时，练习程序运行超时\n期望：正常退出并输出 {expected:?}\n实际：3 秒内尚未退出"
            );
        }
        std::thread::sleep(Duration::from_millis(10));
    }
}

fn check_case(file: &str, expected_output: impl Fn(&str) -> String) {
    check_inputs(
        file,
        &["travel/expense-policy", "差旅/住宿/补充"],
        "请核对打印的内容和顺序",
        expected_output,
    );
}

fn quoted_lines(output: &str) -> String {
    output
        .lines()
        .map(|line| format!("{line:?}"))
        .collect::<Vec<_>>()
        .join("\n")
}

fn check_inputs(file: &str, inputs: &[&str], hint: &str, expected_output: impl Fn(&str) -> String) {
    let temp = TempDir::new(file);
    let binary = temp.0.join(format!("run{}", env::consts::EXE_SUFFIX));
    compile(file, &binary);
    for input in inputs {
        let expected = expected_output(input);
        let output = run(&binary, &temp.0, input, &expected);
        assert!(
            output.lines().eq(expected.lines()),
            "exercises/{file}.rs 输入 {input:?} 时输出不符。{hint}\n期望：\n{}\n实际：\n{}",
            quoted_lines(&expected),
            quoted_lines(&output),
        );
    }
}

#[test]
fn alias_keeps_input() {
    check_case("01_reuse", |input| {
        format!("第一次：{input}\n第二次：{input}")
    });
}

#[test]
fn length_keeps_input() {
    check_case("02_length", |input| {
        format!("字节数：{}\n原文：{input}", input.len())
    });
}

#[test]
fn edit_updates_input() {
    check_case("03_edit", |input| format!("更新：{input}/v2"));
}

#[test]
fn draft_preserves_published() {
    check_case("04_draft", |input| {
        format!("已发布：{input}\n草稿：{input}/v2")
    });
}

#[test]
fn edits_run_in_order() {
    check_case("05_sequence", |input| format!("更新：{input}/v2/复核"));
}

#[test]
fn preview_finishes_before_edit() {
    check_case("06_preview", |input| {
        format!("预览：{input}\n更新：{input}/v2")
    });
}

#[test]
fn slice_keeps_document() {
    check_inputs(
        "07_document",
        &[
            "travel/expense-policy",
            "finance/expense-policy",
            "差旅/住宿/补充",
            "技术文档/部署",
        ],
        "请按当前输入里第一个斜杠的位置切片，保留后面的完整内容",
        |input| {
            let (_, document) = input.split_once('/').expect("测试输入包含斜杠");
            format!("文档：{document}")
        },
    );
}

#[test]
fn trim_survives_call() {
    check_inputs(
        "08_trim",
        &[
            "  travel/expense-policy  ",
            "\u{3000}finance/住宿\t",
            "   ",
            "   差旅/住宿 补充 \t",
        ],
        "请检查首尾两端的空白是否都已清理，并保留中间的空白和原文",
        |input| format!("清理：{}\n原文：[{input}]", input.trim()),
    );
}
