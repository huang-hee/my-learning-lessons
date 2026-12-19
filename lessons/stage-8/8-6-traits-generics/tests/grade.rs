use std::fs;
use std::io::{self, ErrorKind};
use std::panic::catch_unwind;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

use policy_store::{
    FileStore, Lookup, MemoryStore, PolicyId, PolicyStore, StoreError, read_dynamic, read_static,
    select_store,
};

static NEXT_DIR: AtomicU64 = AtomicU64::new(0);

struct Sandbox(PathBuf);

impl Sandbox {
    fn new() -> Self {
        loop {
            let number = NEXT_DIR.fetch_add(1, Ordering::Relaxed);
            let path = std::env::temp_dir()
                .join(format!("mll-policy-store-{}-{number}", std::process::id()));
            match fs::create_dir(&path) {
                Ok(()) => return Self(path),
                Err(error) if error.kind() == ErrorKind::AlreadyExists => continue,
                Err(error) => {
                    panic!("无法准备文件后端的测试目录\n期望：能在临时目录创建目录\n实际：{error}")
                }
            }
        }
    }

    fn write(&self, relative: &str, bytes: &[u8]) -> PathBuf {
        let path = self.0.join(relative);
        let created = fs::create_dir_all(path.parent().expect("测试路径有父目录"))
            .and_then(|()| fs::write(&path, bytes));
        if let Err(error) = created {
            panic!("无法准备文件后端的测试数据\n期望：测试文件可写\n实际：{error}");
        }
        path
    }

    fn store(&self) -> FileStore {
        FileStore::new(self.0.clone())
    }
}

impl Drop for Sandbox {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn id(library: &str, document: &str, version: u32) -> PolicyId {
    PolicyId::new(library, document, version).unwrap_or_else(|| {
        panic!("构建合法制度身份失败\n期望：得到 {library}/{document}@v{version}\n实际：None")
    })
}

fn expect_text(label: &str, expected: Option<&str>, lookup: impl FnOnce() -> Lookup) {
    match catch_unwind(std::panic::AssertUnwindSafe(lookup)) {
        Ok(Ok(actual)) if actual.as_deref() == expected => {}
        Ok(actual) => panic!("{label}\n期望：Ok({expected:?})\n实际：{actual:?}"),
        Err(_) => panic!("{label}\n期望：Ok({expected:?})\n实际：读取时发生 panic"),
    }
}

fn expect_error(
    label: &str,
    expected: &Path,
    kind: ErrorKind,
    lookup: impl FnOnce() -> Lookup,
) -> io::Error {
    match catch_unwind(std::panic::AssertUnwindSafe(lookup)) {
        Ok(Err(StoreError::Read { path, source })) if path == expected && source.kind() == kind => {
            source
        }
        Ok(actual) => panic!(
            "{label}\n期望：读取错误，路径为 {}，错误种类为 {kind:?}\n实际：{actual:?}",
            expected.display()
        ),
        Err(_) => panic!(
            "{label}\n期望：读取错误，路径为 {}，错误种类为 {kind:?}\n实际：读取时发生 panic",
            expected.display()
        ),
    }
}

fn expect_original_error(
    label: &str,
    path: &Path,
    expected: &io::Error,
    lookup: impl FnOnce() -> Lookup,
) {
    let actual = expect_error(label, path, expected.kind(), lookup);
    if actual.raw_os_error() != expected.raw_os_error()
        || actual.to_string() != expected.to_string()
    {
        panic!(
            "{label}\n期望：保留 {} 的原始错误 {expected:?}\n实际：{actual:?}",
            path.display()
        );
    }
}

#[test]
fn memory_uses_full_identity() {
    let variants = [
        ("travel", "expense-policy", 1, "500"),
        ("travel", "expense-policy", 2, "650"),
        ("finance", "expense-policy", 2, "复核"),
        ("travel", "meal-policy", 2, "餐补"),
    ];
    let rows = variants
        .into_iter()
        .map(|(library, document, version, text)| (id(library, document, version), text.to_owned()))
        .collect();
    let store = MemoryStore::new(rows);

    for (library, document, version, text) in variants {
        let label = format!("内存后端读取 {library}/{document}@v{version} 的正文有误");
        expect_text(&label, Some(text), || {
            store.get(&id(library, document, version))
        });
    }
}

#[test]
fn memory_distinguishes_empty_and_missing() {
    let store = MemoryStore::new(vec![
        (id("travel", "expense-policy", 8), "旧版正文".to_owned()),
        (id("travel", "expense-policy", 9), String::new()),
    ]);
    expect_text("内存里的空制度被误判为缺失", Some(""), || {
        store.get(&id("travel", "expense-policy", 9))
    });
    for (library, document, version) in [
        ("finance", "expense-policy", 9),
        ("travel", "meal-policy", 9),
        ("travel", "expense-policy", 10),
    ] {
        let label = format!("内存缺少 {library}/{document}@v{version} 时应返回缺失");
        expect_text(&label, None, || store.get(&id(library, document, version)));
    }
}

#[test]
fn file_uses_full_identity_and_real_content() {
    let sandbox = Sandbox::new();
    let items = [
        ("travel", "expense-policy", 1, "500\n"),
        ("travel", "expense-policy", 2, "650"),
        ("finance", "expense-policy", 2, "财务复核"),
        ("travel", "meal-policy", 2, "饭补"),
    ];
    for (library, document, version, text) in items {
        sandbox.write(
            &format!("{library}/{document}/v{version}.txt"),
            text.as_bytes(),
        );
    }

    let store = sandbox.store();
    for (library, document, version, text) in items {
        let label = format!("文件后端读取 {library}/{document}@v{version} 的正文有误");
        expect_text(&label, Some(text), || {
            store.get(&id(library, document, version))
        });
    }

    sandbox.write("finance/expense-policy/v2.txt", "复核已变更".as_bytes());
    expect_text(
        "文件后端没有读到重新写入的正文",
        Some("复核已变更"),
        || store.get(&id("finance", "expense-policy", 2)),
    );
}

#[test]
fn file_distinguishes_empty_and_missing() {
    let sandbox = Sandbox::new();
    sandbox.write("travel/expense-policy/v4.txt", b"");
    let store = sandbox.store();
    expect_text(
        "空文件里有一份正文为空的制度",
        Some(""),
        || store.get(&id("travel", "expense-policy", 4)),
    );
    expect_text("文件不存在时应返回制度缺失", None, || {
        store.get(&id("travel", "expense-policy", 5))
    });
}

#[test]
fn file_preserves_read_error() {
    let sandbox = Sandbox::new();
    let path = sandbox.write("travel/expense-policy/v8.txt", &[0xff]);
    let source = expect_error(
        "损坏的正文应报告读取错误",
        &path,
        ErrorKind::InvalidData,
        || sandbox.store().get(&id("travel", "expense-policy", 8)),
    );
    let read_error = fs::read_to_string(&path).expect_err("测试文件包含无效的 UTF-8");
    let bytes = fs::read(&path).expect("测试文件应可读");
    let decode_error = String::from_utf8(bytes).expect_err("测试字节不能解码为 UTF-8");
    let reasons = [read_error.to_string(), decode_error.to_string()];
    let mut causes = std::iter::successors(Some(&source as &dyn std::error::Error), |error| {
        error.source()
    });
    if !causes.any(|error| reasons.contains(&error.to_string())) {
        panic!(
            "损坏的正文应保留 UTF-8 解码失败的原因\n期望：在读取错误中保留原因 {:?} 或 {:?}\n实际：{source:?}",
            reasons[0], reasons[1]
        );
    }

    let directory = path.with_file_name("v9.txt");
    fs::create_dir(&directory).unwrap_or_else(|error| {
        panic!("无法准备读取错误的测试目录\n期望：可创建测试目录\n实际：{error}")
    });
    let expected = fs::read_to_string(&directory).expect_err("目录不能当作文本文件读取");
    expect_original_error(
        "制度路径指向目录时，应返回读取错误并保留系统给出的原因",
        &directory,
        &expected,
        || sandbox.store().get(&id("travel", "expense-policy", 9)),
    );
}

struct Probe {
    key: PolicyId,
    reply: fn() -> Lookup,
}

impl PolicyStore for Probe {
    fn get(&self, key: &PolicyId) -> Lookup {
        assert_eq!(key, &self.key, "应把收到的完整制度身份传给后端");
        (self.reply)()
    }
}

fn probe_read_error() -> io::Error {
    io::Error::new(ErrorKind::PermissionDenied, "探针报告存储不可读")
}

fn expect_forwarded_results(entry: &str, read: impl Fn(&Probe, &PolicyId) -> Lookup) {
    type Sample = (PolicyId, Option<&'static str>, fn() -> Lookup);
    let samples: [Sample; 3] = [
        (id("finance", "meal-policy", 7), Some("  正文\n"), || {
            Ok(Some("  正文\n".to_owned()))
        }),
        (id("travel", "meal-policy", 7), Some(""), || {
            Ok(Some(String::new()))
        }),
        (id("travel", "meal-policy", 8), None, || Ok(None)),
    ];
    for (key, expected, reply) in samples {
        let probe = Probe { key, reply };
        expect_text(
            &format!("{entry}应按完整身份读取，并原样返回正文、空正文或缺失"),
            expected,
            || read(&probe, &probe.key),
        );
    }

    let probe = Probe {
        key: id("travel", "expense-policy", 8),
        reply: || {
            Err(StoreError::Read {
                path: PathBuf::from("probe.txt"),
                source: probe_read_error(),
            })
        },
    };
    expect_original_error(
        &format!("{entry}应原样返回后端读取错误"),
        Path::new("probe.txt"),
        &probe_read_error(),
        || read(&probe, &probe.key),
    );
}

#[test]
fn static_reads_the_supplied_store() {
    let key = id("finance", "meal-policy", 7);
    let memory = MemoryStore::new(vec![(id("finance", "meal-policy", 7), "内存值".into())]);
    expect_text(
        "静态入口应读取传入的内存实现",
        Some("内存值"),
        || read_static(&memory, &key),
    );
    // 直接传函数，让编译器检查入口能否接收具体类型。
    expect_forwarded_results("静态入口", read_static);
}

#[test]
fn dynamic_reads_the_supplied_store() {
    let key = id("travel", "meal-policy", 6);
    let missing = id("finance", "meal-policy", 6);
    let sandbox = Sandbox::new();
    sandbox.write("travel/meal-policy/v6.txt", "文件值".as_bytes());
    let files = sandbox.store();
    let backend: &dyn PolicyStore = &files;
    expect_text(
        "动态入口应调用传入的文件实现",
        Some("文件值"),
        || read_dynamic(backend, &key),
    );
    expect_text("动态入口应保留后端给出的缺失", None, || {
        read_dynamic(backend, &missing)
    });
    expect_forwarded_results("动态入口", |probe, key| {
        let backend: &dyn PolicyStore = probe;
        read_dynamic(backend, key)
    });
}

#[test]
fn runtime_selection_uses_the_requested_backend() {
    let sandbox = Sandbox::new();
    sandbox.write("travel/expense-policy/v4.txt", "后端的文件值".as_bytes());
    let key = id("travel", "expense-policy", 4);
    let memory = || {
        MemoryStore::new(vec![(
            id("travel", "expense-policy", 4),
            "后端的内存值".into(),
        )])
    };

    for (mode, expected) in [("file", "后端的文件值"), ("memory", "后端的内存值")] {
        let selected = catch_unwind(|| select_store(mode, memory(), sandbox.store()));
        let store = match selected {
            Ok(Some(store)) => store,
            Ok(None) => panic!("选择 {mode} 后端失败\n期望：选到后端\n实际：None"),
            Err(_) => panic!("选择 {mode} 后端失败\n期望：选到后端\n实际：选择时发生 panic"),
        };
        expect_text(
            &format!("{mode} 选中了错误的后端"),
            Some(expected),
            || store.get(&key),
        );
    }

    match catch_unwind(|| select_store("invalid", memory(), sandbox.store())) {
        Ok(None) => {}
        Ok(Some(_)) => panic!("未知选项被识别为后端\n期望：None\n实际：选到了后端"),
        Err(_) => panic!("未知选项触发 panic\n期望：None\n实际：选择时发生 panic"),
    }
}
