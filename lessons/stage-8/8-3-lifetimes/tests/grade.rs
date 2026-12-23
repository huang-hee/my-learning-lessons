use policy_lifetimes::{PolicyRef, parse_policy, select_policy};
use std::env;
use std::fs;
use std::panic::{self, AssertUnwindSafe, catch_unwind};
use std::process::Command;
use std::ptr;
use std::sync::Mutex;

static CRASH: Mutex<String> = Mutex::new(String::new());

/// 运行练习函数。崩溃时把位置和原因写进说明。
fn checked<'a>(
    record: &str,
    expectation: &str,
    call: impl FnOnce() -> Option<PolicyRef<'a>>,
) -> Option<PolicyRef<'a>> {
    let previous = panic::take_hook();
    panic::set_hook(Box::new(|info| {
        let place = info
            .location()
            .map_or(String::from("未知位置"), |at| at.to_string());
        let payload = info.payload();
        let reason = payload
            .downcast_ref::<String>()
            .map(String::as_str)
            .or_else(|| payload.downcast_ref::<&str>().copied())
            .unwrap_or("没有说明");
        if let Ok(mut crash) = CRASH.lock() {
            *crash = format!("程序崩溃了，位置是 {place}\n原因：{reason}");
        }
    }));
    let result = catch_unwind(AssertUnwindSafe(call));
    panic::set_hook(previous);
    result.unwrap_or_else(|_| {
        let crash = CRASH.lock().map_or(String::new(), |crash| crash.clone());
        panic!("处理 {record:?} 时程序崩溃。\n期望：{expectation}\n实际：{crash}")
    })
}

fn fields<'a>(policy: &PolicyRef<'a>) -> [&'a str; 3] {
    [policy.library, policy.document, policy.version]
}

fn expect_fields(actual: Option<&PolicyRef<'_>>, expected: [&str; 3], record: &str) {
    let actual = actual.map(fields);
    assert!(
        actual == Some(expected),
        "没有从 {record:?} 提取出正确的制度身份。\n期望：{expected:?}\n实际：{actual:?}"
    );
}

fn expect_borrowed(actual: Option<PolicyRef<'_>>, expected: [&str; 3], record: &str) {
    let Some(policy) = actual else {
        panic!("合法标识 {record:?} 没有解析结果。\n期望：三个源片段 {expected:?}\n实际：None");
    };
    for ((name, actual), expected) in ["库名", "文档名", "版本"]
        .into_iter()
        .zip(fields(&policy))
        .zip(expected)
    {
        assert!(
            ptr::eq(actual, expected),
            "{name}没有借自 {record:?} 中的对应片段。\n期望：与源片段 {expected:?} 地址和长度一致\n实际：返回 {actual:?}，地址或长度不同"
        );
    }
}

fn expect_rejected(record: &str) {
    let actual = checked(record, "返回 None", || parse_policy(record));
    assert!(
        actual.is_none(),
        "接受了格式无效的制度标识 {record:?}。\n期望：None\n实际：{actual:?}"
    );
}

#[test]
fn identifies_policy() {
    for (record, expected) in [
        (
            "travel/expense-policy@v1",
            ["travel", "expense-policy", "v1"],
        ),
        (
            "travel/expense-policy@v2",
            ["travel", "expense-policy", "v2"],
        ),
        (
            "finance/expense-policy@v2",
            ["finance", "expense-policy", "v2"],
        ),
        ("people/onboarding@r42", ["people", "onboarding", "r42"]),
    ] {
        let parsed = checked(record, "返回正确的三个字段", || {
            parse_policy(record)
        });
        expect_fields(parsed.as_ref(), expected, record);
    }
}

#[test]
fn borrows_all_fields() {
    for input in [
        "travel/expense-policy@v2",
        "repeat/repeat@repeat",
        "差旅/住宿标准@修订二",
    ] {
        let record = input.to_owned();
        let (library, rest) = record.split_once('/').unwrap();
        let (document, version) = rest.split_once('@').unwrap();
        let parsed = checked(&record, "直接借用输入的三个字段", || {
            parse_policy(&record)
        });
        expect_borrowed(parsed, [library, document, version], &record);
    }
}

#[test]
fn rejects_missing_separator() {
    for record in ["travel expense-policy@v2", "travel/expense-policy v2", ""] {
        expect_rejected(record);
    }
}

#[test]
fn handles_utf8_and_padding() {
    let record = String::from("\t差旅\u{3000}/ 住宿 标准 🏨 \t@\u{3000}修订二\n");
    let (library, rest) = record.split_once('/').unwrap();
    let (document, version) = rest.split_once('@').unwrap();
    let parsed = checked(&record, "去掉两端空白并保留有效字符", || {
        parse_policy(&record)
    });
    expect_fields(parsed.as_ref(), ["差旅", "住宿 标准 🏨", "修订二"], &record);
    expect_borrowed(
        parsed,
        [library.trim(), document.trim(), version.trim()],
        &record,
    );
}

#[test]
fn rejects_empty_fields() {
    for record in [
        "/expense-policy@v2",
        " \t /expense-policy@v2",
        "travel/\u{3000}@v2",
        "travel/expense-policy@",
        "travel/expense-policy@  \t",
    ] {
        expect_rejected(record);
    }
}

#[test]
fn rejects_invalid_separator_layout() {
    for record in [
        "travel//expense-policy@v2",
        "travel/hr/expense-policy@v2",
        "travel/expense-policy@@v2",
        "travel/expense-policy@v2@backup",
        "travel@finance/expense-policy@v2",
        "travel/expense-policy@v2/v3",
        "travel@expense-policy/v2",
    ] {
        expect_rejected(record);
    }
}

#[test]
fn selects_only_requested_library() {
    let matched = " \ttravel / expense-policy @ v2 ";
    let parsed = checked(matched, "返回 travel 的制度身份", || {
        select_policy(matched, "travel")
    });
    expect_fields(parsed.as_ref(), ["travel", "expense-policy", "v2"], matched);

    for (record, filter) in [
        ("finance/expense-policy@v2", "travel"),
        ("travel/expense-policy@v2", "Travel"),
        ("travel/expense-policy@v2", "trav"),
        ("travel/expense-policy@v2", " travel "),
        ("travel/expense-policy@", "travel"),
        ("travel/hr/expense-policy@v2", "travel"),
        ("travel/expense-policy@v2/备份", "travel"),
        ("travel/expense-policy@@v2", "travel"),
        ("travel/expense-policy@v2@backup", "travel"),
        ("travel@expense-policy/v2", "travel"),
    ] {
        let actual = checked(record, "返回 None", || select_policy(record, filter));
        assert!(
            actual.is_none(),
            "筛选条件 {filter:?} 下接受了 {record:?}。\n期望：None\n实际：{actual:?}"
        );
    }
}

/// 用 rustc 单独检查一遍练习代码。编译器标出 unsafe 时，返回它的位置。
fn unsafe_places() -> Vec<String> {
    let out = env::temp_dir().join(format!("mll-8-3-{}.rmeta", std::process::id()));
    let checked = Command::new(env::var_os("RUSTC").unwrap_or_else(|| "rustc".into()))
        .current_dir(env!("CARGO_MANIFEST_DIR"))
        .args(["--edition=2024", "--crate-type=lib", "--crate-name=probe"])
        .args(["--emit=metadata", "--color=never", "--error-format=short"])
        .args(["-F", "unsafe_code", "-o"])
        .arg(&out)
        .arg("src/lib.rs")
        .output();
    let _ = fs::remove_file(&out);
    let checked = checked.unwrap_or_else(|error| {
        panic!("判题准备失败：启动 rustc\n期望：Rust 工具链可用\n实际：{error}")
    });
    String::from_utf8_lossy(&checked.stderr)
        .lines()
        .filter(|line| line.contains(": error") && line.contains("unsafe"))
        .map(str::to_owned)
        .collect()
}

#[test]
fn selection_borrows_only_record() {
    let places = unsafe_places();
    assert!(
        places.is_empty(),
        "练习代码用了 unsafe，编译器不再核对返回值借自哪里。\n期望：在签名里标出返回值和 record 共用一个生命周期，不写 unsafe\n实际：\n{}",
        places.join("\n")
    );

    for (input, library_name) in [
        ("finance/expense-policy@v2", "finance"),
        ("\t差旅\u{3000}/ 住宿标准 @ 修订二\n", "差旅"),
    ] {
        let record = String::from(input);
        let selected = {
            let filter = String::from(library_name);
            checked(&record, "返回直接借自制度标识的字段", || {
                select_policy(&record, &filter)
            })
        };

        let (library, rest) = record.split_once('/').unwrap();
        let (document, version) = rest.split_once('@').unwrap();
        expect_borrowed(
            selected,
            [library.trim(), document.trim(), version.trim()],
            &record,
        );
    }
}
