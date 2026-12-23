use std::any::type_name;
use std::fs;
use std::io::{self, ErrorKind};
use std::marker::PhantomData;
use std::panic::{catch_unwind, set_hook, take_hook};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, MutexGuard, Once, PoisonError};

use policy_store::{
    FileStore, Layered, Lookup, MemoryStore, PolicyId, PolicyStore, StoreError, read_dynamic,
    read_static, select_store,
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

/// 运行学习者的代码，panic 时返回「在哪里、说了什么」。
fn run_exercise<T>(run: impl FnOnce() -> T) -> Result<T, String> {
    watch_crashes();
    catch_unwind(std::panic::AssertUnwindSafe(run)).map_err(|_| {
        let place = crashes().first().cloned();
        format!("程序 panic 了\n{}", place.unwrap_or_default())
    })
}

fn expect_text(label: &str, expected: Option<&str>, lookup: impl FnOnce() -> Lookup) {
    match run_exercise(lookup) {
        Ok(Ok(actual)) if actual.as_deref() == expected => {}
        Ok(actual) => panic!("{label}\n期望：Ok({expected:?})\n实际：{actual:?}"),
        Err(crash) => panic!("{label}\n期望：Ok({expected:?})\n实际：{crash}"),
    }
}

fn expect_error(
    label: &str,
    expected: &Path,
    kind: ErrorKind,
    lookup: impl FnOnce() -> Lookup,
) -> io::Error {
    match run_exercise(lookup) {
        Ok(Err(StoreError::Read { path, source })) if path == expected && source.kind() == kind => {
            source
        }
        Ok(actual) => panic!(
            "{label}\n期望：读取错误，路径为 {}，错误种类为 {kind:?}\n实际：{actual:?}",
            expected.display()
        ),
        Err(crash) => panic!(
            "{label}\n期望：读取错误，路径为 {}，错误种类为 {kind:?}\n实际：{crash}",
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
        let selected = run_exercise(|| select_store(mode, memory(), sandbox.store()));
        let store = match selected {
            Ok(Some(store)) => store,
            Ok(None) => panic!("选择 {mode} 后端失败\n期望：选到后端\n实际：None"),
            Err(crash) => panic!("选择 {mode} 后端失败\n期望：选到后端\n实际：{crash}"),
        };
        expect_text(
            &format!("{mode} 选中了错误的后端"),
            Some(expected),
            || store.as_ref().get(&key),
        );
    }

    match run_exercise(|| select_store("invalid", memory(), sandbox.store())) {
        Ok(None) => {}
        Ok(Some(_)) => panic!("未知选项被识别为后端\n期望：None\n实际：选到了后端"),
        Err(crash) => panic!("未知选项触发 panic\n期望：None\n实际：{crash}"),
    }
}

const CHILD: &str = "MLL_POLICY_STORE_CHILD";

/// 转发时调用了自己会用完栈，整个进程直接退出。单独开一个进程运行，其余要求照常判完。
fn in_child_process(name: &str, body: fn()) {
    if std::env::var_os(CHILD).is_some() {
        return body();
    }
    let output = std::env::current_exe().and_then(|program| {
        Command::new(program)
            .args(["--exact", name, "--nocapture", "--test-threads=1"])
            .env(CHILD, "1")
            .env_remove("RUST_BACKTRACE")
            .output()
    });
    let output = output.unwrap_or_else(|error| {
        panic!("判题准备失败：启动单独的进程\n期望：能启动\n实际：{error}")
    });
    if output.status.success() {
        return;
    }
    let stderr = String::from_utf8_lossy(&output.stderr);
    if stderr.contains("overflowed its stack") {
        panic!(
            "get 一直在调用自己，把栈用完了。检查两处 self.get(id)：Box 的 get 要先用 ** 取到盒子里的后端，Layered 的 get 要去调用 first 和 second 的 get\n期望：转给里面的后端\n实际：{}",
            stderr.trim()
        );
    }
    // 被接住的 panic 也会打印，最后一次才是让这条要求失败的那次。
    // 清理时又 panic 一次，进程会被系统终止，最后几次出自标准库，这时找最后一次出自练习代码的
    let crashes: Vec<&str> = stderr.split("panicked at ").skip(1).collect();
    let last = if output.status.code().is_some_and(|code| code >= 0) {
        crashes.last()
    } else {
        crashes.iter().rfind(|crash| crash.starts_with("src"))
    };
    let last = last.copied().unwrap_or(&stderr);
    let (place, message) = last.split_once(":\n").unwrap_or(("", last));
    let message = message.split("\nnote: ").next().unwrap_or(message).trim();
    if message.contains("\n期望：") {
        panic!("{message}");
    }
    panic!(
        "检查组合后端时程序 panic 了\n期望：正常返回查询结果\n实际：程序 panic 了\n{place}:\n{message}"
    );
}

fn short(name: &str) -> String {
    name.replace("policy_store::", "")
}

/// 查一个类型是不是 Send。用 `(&kind).is_send()` 调用：是 Send 时选中第一个实现，否则落到第二个。
struct Kind<T>(PhantomData<T>);

impl<T> Kind<T> {
    fn new() -> Self {
        Self(PhantomData)
    }

    fn of(_: &T) -> Self {
        Self::new()
    }
}

trait SendKind {
    fn is_send(&self) -> bool {
        true
    }
}

impl<T: Send> SendKind for Kind<T> {}

trait AnyKind {
    fn is_send(&self) -> bool {
        false
    }
}

impl<T> AnyKind for &Kind<T> {}

#[test]
fn layered_falls_back_to_the_second_store() {
    in_child_process("layered_falls_back_to_the_second_store", || {
        let row = |version, text: &str| (id("travel", "expense-policy", version), text.to_owned());
        let sandbox = Sandbox::new();
        sandbox.write("travel/expense-policy/v1.txt", "旧版".as_bytes());
        sandbox.write("travel/expense-policy/v2.txt", "已发布".as_bytes());
        let broken = sandbox.write("travel/expense-policy/v5.txt", &[0xff]);
        let get =
            |store: &dyn PolicyStore, version| store.get(&id("travel", "expense-policy", version));

        let boxed: Box<dyn PolicyStore> = Box::new(MemoryStore::new(vec![row(2, "盒子里的正文")]));
        expect_text(
            "装在 Box 里的后端没有查到盒子里的制度，请检查 Box 的 get 有没有转给里面的后端",
            Some("盒子里的正文"),
            || get(&boxed, 2),
        );

        let drafts = vec![row(2, "修订稿"), row(3, "")];
        let store = Layered::new(MemoryStore::new(drafts), sandbox.store());
        let kind = std::any::type_name_of_val(&store);
        let (memory, file) = (type_name::<MemoryStore>(), type_name::<FileStore>());
        if !kind.contains(memory) || !kind.contains(file) {
            panic!(
                "Layered 的类型里看不出装的是哪两个后端。请让它对两个后端的类型都用泛型参数，不要统一装成 Box<dyn PolicyStore>\n期望：Layered<{}, {}>\n实际：{}",
                short(memory),
                short(file),
                short(kind)
            );
        }
        // 两个后端都能送进别的线程，装着它们的 Layered 却不能，说明里面是 Box<dyn PolicyStore>。
        // 两个这样的盒子至少占四个指针的大小
        let inputs = (Kind::<MemoryStore>::new(), Kind::<FileStore>::new());
        let hides_backends = (&inputs.0).is_send()
            && (&inputs.1).is_send()
            && !(&Kind::of(&store)).is_send()
            && size_of_val(&store) >= 4 * size_of::<usize>();
        if hides_backends {
            panic!(
                "Layered 有类型参数，里面装的却还是 Box<dyn PolicyStore>。请把两个字段的类型写成类型参数\n期望：first: A，second: B\n实际：后端能送进别的线程，装进 Layered 以后就不能了"
            );
        }
        expect_text(
            "两个后端都有时，应返回前一个的正文",
            Some("修订稿"),
            || get(&store, 2),
        );
        expect_text(
            "前一个后端查不到时，应再查后一个",
            Some("旧版"),
            || get(&store, 1),
        );
        expect_text(
            "前一个后端里正文为空，也算查到了，不应再查后一个",
            Some(""),
            || get(&store, 3),
        );
        expect_text("两个后端都没有时应返回缺失", None, || {
            get(&store, 9)
        });
        expect_error(
            "后一个后端读取失败时，应把错误返回给调用方",
            &broken,
            ErrorKind::InvalidData,
            || get(&store, 5),
        );

        let backup = MemoryStore::new(vec![row(5, "不该用到")]);
        let store = Layered::new(sandbox.store(), backup);
        expect_error(
            "前一个后端读取失败时，应直接返回错误，不能当成查不到",
            &broken,
            ErrorKind::InvalidData,
            || get(&store, 5),
        );

        // 组合后端自己也是后端，可以再放进另一个组合后端
        let chosen = select_store("file", MemoryStore::new(Vec::new()), sandbox.store());
        let Some(chosen) = chosen else {
            panic!("无法检查运行时选出的后端，先完成 select_store\n期望：选到文件后端\n实际：None");
        };
        let nested = Layered::new(
            MemoryStore::new(Vec::new()),
            Layered::new(chosen, MemoryStore::new(vec![row(4, "最后一层")])),
        );
        expect_text(
            "运行时选出的后端放进组合后端后应能查到",
            Some("已发布"),
            || get(&nested, 2),
        );
        expect_text(
            "组合后端套组合后端时，最里面一层也要查到",
            Some("最后一层"),
            || get(&nested, 4),
        );
    });
}
