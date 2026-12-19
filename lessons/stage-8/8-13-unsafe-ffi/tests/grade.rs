use policy_native::{PolicyError, lookup_limit, lookup_raw};
use std::fmt::Debug;
use std::panic::{AssertUnwindSafe, catch_unwind};
use std::process::Command;
use std::ptr::null;

fn expect<T: Debug + PartialEq>(description: &str, expected: T, actual: impl FnOnce() -> T) {
    match catch_unwind(AssertUnwindSafe(actual)) {
        Ok(actual) if actual == expected => {}
        Ok(actual) => panic!("{description}\n期望：{expected:?}\n实际：{actual:?}"),
        Err(_) => panic!("{description}\n期望：{expected:?}\n实际：查询时触发 panic"),
    }
}

#[test]
fn matches_travel_versions() {
    expect("无法查到差旅制度 v1 的上限", Ok(500), || {
        lookup_limit(b"travel/expense-policy@v1")
    });
    expect("无法查到差旅制度 v2 的上限", Ok(650), || {
        lookup_limit(b"travel/expense-policy@v2")
    });
}

#[test]
fn distinguishes_finance_library() {
    expect("财务库的同名制度取错了上限", Ok(900), || {
        lookup_limit(b"finance/expense-policy@v2")
    });
}

#[test]
fn rejects_unknown_identity() {
    for key in [
        "",
        "expense-policy@v2",
        "travel/expense-policy",
        "travel/expense-policy@v3",
        "finance/expense-policy@v1",
        "travel/lunch-policy@v2",
        "other/expense-policy@v2",
        "travel/expense-policy@v2 ",
        "Travel/expense-policy@v2",
        "travel/expense-policy@v2\0",
    ] {
        expect(
            &format!("输入 {key:?} 不应匹配任何制度"),
            Err(PolicyError::UnknownPolicy),
            || lookup_limit(key.as_bytes()),
        );
    }
}

#[test]
fn rejects_invalid_utf8() {
    for bytes in [&[0xff][..], &[0xe6, 0x97][..]] {
        expect(
            "坏字节或截断的中文需要报告编码错误",
            Err(PolicyError::InvalidUtf8),
            || lookup_limit(bytes),
        );
    }
    expect(
        "合法多字节内容应进入制度匹配",
        Err(PolicyError::UnknownPolicy),
        || lookup_limit("travel/差旅制度@v2".as_bytes()),
    );
}

#[test]
fn limits_input_by_bytes() {
    expect(
        "64 字节应进入匹配",
        Err(PolicyError::UnknownPolicy),
        || lookup_limit(&[b'a'; 64]),
    );
    expect("65 字节应该拒绝", Err(PolicyError::TooLong), || {
        lookup_limit(&[b'a'; 65])
    });
    expect(
        "65 字节的输入即使包含坏字节，也应先报告长度错误",
        Err(PolicyError::TooLong),
        || lookup_limit(&[0xff; 65]),
    );
    let key = "差".repeat(22);
    expect(
        "22 个「差」共有 66 字节",
        Err(PolicyError::TooLong),
        || lookup_limit(key.as_bytes()),
    );
}

fn raw_checks() {
    // SAFETY: 这些异常输入属于 lookup_raw 声明的可检查分支。
    expect(
        "空输入应进入制度匹配",
        Err(PolicyError::UnknownPolicy),
        || unsafe { lookup_raw(null(), 0) },
    );
    expect(
        "非空输入缺少字节地址",
        Err(PolicyError::MissingBytes),
        || unsafe { lookup_raw(null(), 1) },
    );
    expect(
        "巨大长度应在读取前被拒绝",
        Err(PolicyError::TooLong),
        || unsafe { lookup_raw(null(), usize::MAX) },
    );
    let packet = b"travel/expense-policy@v2?";
    expect(
        "视图末尾的额外字节不应被读取",
        Ok(650),
        || {
            // SAFETY: 指针和长度都在 packet 的范围内，字节保持有效且不修改。
            unsafe { lookup_raw(packet.as_ptr(), packet.len() - 1) }
        },
    );
}

#[test]
fn bounds_raw_borrow() {
    const CHILD_PROBE: &str = "MLL_POLICY_RAW_CHILD";
    if std::env::var_os(CHILD_PROBE).is_some() {
        raw_checks();
        return;
    }

    // 缺少指针检查时，子进程可能终止。其余判题仍应返回结果。
    let path = std::env::current_exe().expect("无法定位原始字节入口的测试程序");
    let output = Command::new(path)
        .args(["--exact", "bounds_raw_borrow", "--nocapture"])
        .env(CHILD_PROBE, "1")
        .output()
        .expect("无法启动原始字节入口的测试程序");
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        let lines: Vec<_> = stderr.lines().collect();
        if let Some(details) = lines
            .windows(3)
            .rev()
            .find(|lines| lines[1].starts_with("期望：") && lines[2].starts_with("实际："))
        {
            panic!("{}", details.join("\n"));
        }
        panic!(
            "原始字节入口未处理测试输入\n期望：先处理异常输入，只对有效地址和长度借用字节\n实际：子进程异常退出，请检查空输入、空指针和长度的处理"
        );
    }
}

fn check_node(mode: &str, expected: &str) {
    let output = Command::new("node")
        .args(["tests/node-probe.mjs", mode])
        .output()
        .unwrap_or_else(|error| panic!("启动 Node 验证失败\n期望：{expected}\n实际：{error}"));
    let stdout = String::from_utf8_lossy(&output.stdout);
    if !output.status.success() || stdout.trim() != expected {
        let stderr = String::from_utf8_lossy(&output.stderr);
        let actual = stderr
            .lines()
            .find(|line| line.starts_with("调用失败"))
            .or_else(|| (!stdout.trim().is_empty()).then(|| stdout.trim()))
            .or_else(|| stderr.lines().find(|line| line.starts_with("error")))
            .unwrap_or("原生模块未完成调用，请单独运行 node demo.mjs 检查");
        panic!("Node 原生模块的调用结果不符\n期望：{expected}\n实际：{actual}");
    }
}

#[test]
fn loads_real_addon_in_node() {
    check_node("values", "v1=500 v2=650 finance=900 view=650");
}

#[test]
fn reports_native_errors_in_node() {
    check_node(
        "errors",
        "参数、编码、长度、未知制度错误均已验证，后续调用正常",
    );
}
