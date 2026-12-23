use std::process::{Command, Output};

fn run(args: &[&str]) -> Output {
    Command::new(env!("CARGO_BIN_EXE_expense-check"))
        .args(args)
        // 调用栈里大多是标准库的函数，出错的位置在第一行就有
        .env_remove("RUST_BACKTRACE")
        .output()
        .unwrap_or_else(|error| {
            panic!("启动报销核对工具失败\n期望：可以运行编译后的命令\n实际：{error}")
        })
}

fn field<'a>(stdout: &'a str, name: &str) -> Option<&'a str> {
    stdout
        .split_whitespace()
        .filter_map(|entry| entry.split_once('='))
        .find_map(|(key, value)| (key == name).then_some(value))
}

/// 从崩溃信息里取出「src/main.rs:行:列」和原因。
fn crash(stderr: &str) -> Option<(&str, &str)> {
    let (_, rest) = stderr.split_once("panicked at ")?;
    let (place, reason) = rest.split_once(":\n")?;
    let reason = reason.split("\nnote: ").next().unwrap_or(reason);
    Some((place, reason.trim()))
}

fn describe(output: &Output) -> String {
    let stdout = String::from_utf8_lossy(&output.stdout);
    let stderr = String::from_utf8_lossy(&output.stderr);
    if let Some((place, reason)) = crash(&stderr) {
        return format!("程序崩溃了，位置是 {place}\n原因：{reason}");
    }
    let code = match output.status.code() {
        Some(code) => code.to_string(),
        None => String::from("无，程序被系统终止"),
    };
    let shown = |text: &str| match text.trim_end() {
        "" => String::from("空"),
        text => format!("\n{text}"),
    };
    format!(
        "退出码为 {code}\n标准输出：{}\n标准错误：{}",
        shown(&stdout),
        shown(&stderr)
    )
}

fn command_line(args: &[&str]) -> String {
    format!("expense-check {}", args.join(" "))
}

fn expect_stdout(args: &[&str], expected: &[(&str, &str)], hint: &str) {
    let output = run(args);
    let stdout = String::from_utf8_lossy(&output.stdout);
    let command = command_line(args);
    if !output.status.success() || !output.stderr.is_empty() {
        panic!(
            "{hint}\n命令：{command}\n期望：退出码为 0，标准错误为空\n实际：{}",
            describe(&output)
        );
    }
    for (name, value) in expected {
        if field(&stdout, name) != Some(value) {
            panic!(
                "{hint}\n命令：{command}\n期望：标准输出含 {name}={value}\n实际：{}",
                describe(&output)
            );
        }
    }
}

fn expect_invalid(args: &[&str], hint: &str, keyword: &str) {
    let output = run(args);
    let stderr = String::from_utf8_lossy(&output.stderr);
    if output.status.code() != Some(2) || !output.stdout.is_empty() || !stderr.contains(keyword) {
        panic!(
            "{hint}\n命令：{}\n期望：退出码为 2，标准输出为空，标准错误提及「{keyword}」\n实际：{}",
            command_line(args),
            describe(&output)
        );
    }
}

#[test]
fn calculates_v1_limit() {
    for (nights, limit) in [("2", "1000"), ("3", "1500")] {
        expect_stdout(
            &["travel", "v1", nights, "800"],
            &[
                ("制度", "travel/expense-policy@v1"),
                ("每晚", "500"),
                ("晚数", nights),
                ("上限", limit),
                ("申请", "800"),
            ],
            "用第 1 版的每晚额度乘实际晚数，并显示库、文档和版本",
        );
    }
}

#[test]
fn calculates_v2_limit() {
    for (nights, limit) in [("2", "1300"), ("7", "4550")] {
        expect_stdout(
            &["travel", "v2", nights, "1200"],
            &[
                ("制度", "travel/expense-policy@v2"),
                ("每晚", "650"),
                ("晚数", nights),
                ("上限", limit),
                ("申请", "1200"),
            ],
            "第 2 版提高了每晚额度，计算时要使用传入的版本和晚数",
        );
    }
}

#[test]
fn approves_amount_at_or_below_limit() {
    for (version, nights, amount) in [
        ("v1", "2", "999"),
        ("v1", "2", "1000"),
        ("v2", "2", "1100"),
        ("v2", "2", "1300"),
        ("v2", "2", "0"),
        ("v2", "3", "1500"),
        ("v2", "3", "1950"),
    ] {
        expect_stdout(
            &["travel", version, nights, amount],
            &[("结果", "可报销")],
            &format!(
                "用 {version} 制度核对 {nights} 晚、{amount} 元，金额小于或等于这次的总上限时可报销"
            ),
        );
    }
}

#[test]
fn reports_amount_over_limit() {
    for (version, nights, amount) in [("v1", "2", "1001"), ("v2", "2", "1301"), ("v1", "1", "501")]
    {
        expect_stdout(
            &["travel", version, nights, amount],
            &[("结果", "超出上限")],
            &format!(
                "用 {version} 制度核对 {nights} 晚、{amount} 元，金额超出这次的总上限时仍正常退出"
            ),
        );
    }
}

#[test]
fn rejects_unknown_policy() {
    for (library, version) in [
        ("finance", "v1"),
        ("finance", "v2"),
        ("travel", "v0"),
        ("travel", "v3"),
    ] {
        expect_invalid(
            &[library, version, "2", "1000"],
            &format!("制度 {library}/expense-policy@{version} 不受支持，检查库名和版本是否匹配"),
            "制度",
        );
    }
}

#[test]
fn validates_nights() {
    for (nights, limit) in [("1", "650"), ("365", "237250")] {
        expect_stdout(
            &["travel", "v2", nights, "0"],
            &[("上限", limit)],
            "晚数的两个边界都是合法输入",
        );
    }
    for invalid in ["0", "366", "-1", "2.5", "两"] {
        expect_invalid(
            &["travel", "v2", invalid, "100"],
            "晚数必须能完整解析成允许范围内的整数，再参与计算",
            "晚数",
        );
    }
}

#[test]
fn validates_amount_and_argument_count() {
    for amount in ["0", "1000000"] {
        expect_stdout(
            &["travel", "v1", "1", amount],
            &[("申请", amount)],
            "金额的两个边界都是合法输入",
        );
    }
    for invalid in ["1000001", "12.5", "1200元", "-1", "4294967296"] {
        expect_invalid(
            &["travel", "v1", "1", invalid],
            "金额必须能完整解析成允许范围内的整数，再参与核对",
            "金额",
        );
    }
    for args in [
        &["travel", "v2", "2"][..],
        &["travel", "v2", "2", "1200", "extra"][..],
    ] {
        expect_invalid(args, "缺少或多给参数时应提示完整用法", "用法");
    }
}
