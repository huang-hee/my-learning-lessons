use std::fs;
#[cfg(unix)]
use std::os::unix::fs::{symlink as symlink_dir, symlink as symlink_file};
#[cfg(windows)]
use std::os::windows::fs::{symlink_dir, symlink_file};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

use travel_policy::{PolicyDocument, PolicyError, read_policy};

const V1: &str = "travel-expense-policy-v1.txt";
const V2: &str = "travel-expense-policy-v2.txt";
const FINANCE_V2: &str = "finance-expense-policy-v2.txt";
const REGISTERED: [(u32, &str); 2] = [(1, V1), (2, V2)];
static NEXT: AtomicU64 = AtomicU64::new(0);

struct Fixture(PathBuf);

impl Fixture {
    fn new() -> Self {
        loop {
            let sequence = NEXT.fetch_add(1, Ordering::Relaxed);
            let root = std::env::temp_dir()
                .join(format!("mll-tauri-grade-{}-{sequence}", std::process::id()));
            match fs::create_dir(&root) {
                Ok(()) => return Self(root),
                Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => continue,
                Err(error) => panic!("无法创建判题目录\n期望：创建独立临时目录\n实际：{error}"),
            }
        }
    }

    fn write(&self, filename: &str, content: impl AsRef<[u8]>) {
        fs::write(self.0.join(filename), content).unwrap_or_else(|error| {
            panic!("无法准备制度样本\n期望：写入临时样本\n实际：{error}");
        });
    }
}

impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn read(
    root: &Path,
    library: &str,
    document: &str,
    version: u32,
) -> Result<PolicyDocument, PolicyError> {
    std::panic::catch_unwind(|| read_policy(root, library, document, version)).unwrap_or_else(
        |_| {
            panic!("读取制度时发生异常\n期望：返回制度或错误枚举\n实际：读取函数 panic");
        },
    )
}

fn travel(root: &Path, version: u32) -> Result<PolicyDocument, PolicyError> {
    read(root, "travel", "expense-policy", version)
}

fn expect_document(
    result: Result<PolicyDocument, PolicyError>,
    version: u32,
    expected_text: &str,
    problem: &str,
) {
    match result {
        Ok(document)
            if document.library == "travel"
                && document.document == "expense-policy"
                && document.version == version
                && document.text == expected_text => {}
        Ok(document) => panic!(
            "{problem}\n期望：travel / expense-policy / v{version}，{} 字节，开头 {:?}\n实际：{} / {} / v{}，{} 字节，开头 {:?}",
            expected_text.len(),
            expected_text.chars().take(24).collect::<String>(),
            document.library,
            document.document,
            document.version,
            document.text.len(),
            document.text.chars().take(24).collect::<String>(),
        ),
        Err(error) => panic!(
            "{problem}\n期望：返回差旅制度 v{version} 的完整引用身份与 {} 字节正文\n实际：{error:?}",
            expected_text.len(),
        ),
    }
}

fn expect_symlink(result: std::io::Result<()>) {
    if let Err(error) = result {
        #[cfg(windows)]
        let expectation = "测试临时目录所在的文件系统支持链接，当前 Windows 环境允许创建符号链接";
        #[cfg(unix)]
        let expectation = "在测试临时目录创建符号链接";
        panic!("判题环境无法创建符号链接\n期望：{expectation}\n实际：{error}");
    }
}

fn expect_error(result: Result<PolicyDocument, PolicyError>, expected: PolicyError, problem: &str) {
    match result {
        Err(actual) if actual == expected => {}
        Err(actual) => panic!("{problem}\n期望：{expected:?}\n实际：{actual:?}"),
        Ok(_) => panic!("{problem}\n期望：{expected:?}\n实际：读取成功并返回了文字"),
    }
}

#[test]
fn read_registered_versions() {
    let fixture = Fixture::new();
    fixture.write(V1, "这次 v1 的样本写着 500 元\n");
    fixture.write(V2, "这次 v2 的样本写着 650 元\n");
    fixture.write(FINANCE_V2, "财务库同名制度");
    let problem = "没有返回已登记版本的正文与完整引用身份";
    expect_document(
        travel(&fixture.0, 1),
        1,
        "这次 v1 的样本写着 500 元\n",
        problem,
    );
    expect_document(
        travel(&fixture.0, 2),
        2,
        "这次 v2 的样本写着 650 元\n",
        problem,
    );
}

#[test]
fn read_latest_file_contents() {
    let fixture = Fixture::new();
    for (version, filename) in REGISTERED {
        let initial = format!("v{version} 初版原文");
        let updated = format!("v{version} 更新后的原文");
        fixture.write(filename, &initial);
        expect_document(
            travel(&fixture.0, version),
            version,
            &initial,
            "初次读取不正确",
        );
        fixture.write(filename, &updated);
        expect_document(
            travel(&fixture.0, version),
            version,
            &updated,
            "再次读取时没有获得更新后的原文",
        );
    }
}

#[test]
fn deny_unregistered_identity() {
    let fixture = Fixture::new();
    fixture.write(V1, "v1");
    fixture.write(V2, "v2");
    fixture.write(FINANCE_V2, "同名");
    fixture.write("travel-expense-policy-v3.txt", "未登记");
    fixture.write("travel-foreign-policy-v2.txt", "其他文档");
    for (library, document, version) in [
        ("finance", "expense-policy", 2),
        ("travel", "foreign-policy", 2),
        ("travel", "expense-policy", 3),
        ("travel", "../expense-policy", 2),
        ("travel", "/expense-policy", 2),
        ("Travel", "expense-policy", 2),
    ] {
        expect_error(
            read(&fixture.0, library, document, version),
            PolicyError::Denied,
            &format!("未登记的制度 {library:?} / {document:?} / v{version} 未被拒绝"),
        );
    }
}

#[test]
fn missing_sample() {
    for (version, other_filename) in [(1, V2), (2, V1)] {
        let fixture = Fixture::new();
        fixture.write(other_filename, "另一版本存在");
        expect_error(
            travel(&fixture.0, version),
            PolicyError::ReadFailed,
            &format!("v{version} 样本缺失时不能回退到另一版本"),
        );
    }
}

#[test]
fn deny_sample_symlink() {
    for (version, filename, other_filename) in [(1, V1, V2), (2, V2, V1)] {
        let fixture = Fixture::new();
        let outside = Fixture::new();
        outside.write(filename, "只在外部临时目录的文字");
        fixture.write(other_filename, "只在内部临时目录的文字");
        let link = fixture.0.join(filename);
        for (target, location) in [
            (outside.0.join(filename), "样本目录外"),
            (fixture.0.join(other_filename), "样本目录内"),
        ] {
            expect_symlink(symlink_file(target, &link));
            expect_error(
                travel(&fixture.0, version),
                PolicyError::Denied,
                &format!("v{version} 文件位置上的符号链接指向{location}，应拒绝读取"),
            );
            fs::remove_file(&link).expect("无法清理测试符号链接");
        }
    }
}

#[test]
fn deny_root_symlink() {
    let fixture = Fixture::new();
    let outside = Fixture::new();
    let link = fixture.0.join("samples");
    expect_symlink(symlink_dir(&outside.0, &link));
    for (version, filename) in REGISTERED {
        outside.write(filename, "外部临时目录的样本");
        expect_error(
            travel(&link, version),
            PolicyError::Denied,
            &format!("读取 v{version} 时，样本目录位置上的符号链接应得到拒绝结果"),
        );
    }
}

#[test]
fn reject_sample_directory() {
    let fixture = Fixture::new();
    for (version, filename) in REGISTERED {
        fs::create_dir(fixture.0.join(filename)).expect("无法准备测试目录");
        expect_error(
            travel(&fixture.0, version),
            PolicyError::ReadFailed,
            &format!("v{version} 文件位置是目录时应报告读取失败"),
        );
    }
}

#[test]
fn reject_invalid_utf8() {
    let fixture = Fixture::new();
    for (version, filename) in REGISTERED {
        fixture.write(filename, [b'A', 0xff]);
        expect_error(
            travel(&fixture.0, version),
            PolicyError::ReadFailed,
            &format!("v{version} 文件不是有效的 UTF-8 时应报告读取失败"),
        );
    }
}

#[test]
fn limit_sample_bytes() {
    let fixture = Fixture::new();
    let max = "差".repeat(2730) + "ab";
    let oversized = format!("{max}c");
    for (version, filename) in REGISTERED {
        fixture.write(filename, &oversized);
        expect_error(
            travel(&fixture.0, version),
            PolicyError::ReadFailed,
            &format!("v{version} 文件有 8193 字节，超过了 8192 字节上限"),
        );
        fixture.write(filename, &max);
        expect_document(
            travel(&fixture.0, version),
            version,
            &max,
            "恰好 8192 字节时应返回完整正文和引用身份",
        );
    }
}
