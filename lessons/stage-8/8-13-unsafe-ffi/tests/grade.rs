use policy_native::{PolicyError, lookup_limit, lookup_raw};
use std::env;
use std::ffi::OsStr;
use std::fmt::Debug;
use std::fs;
use std::panic::{AssertUnwindSafe, catch_unwind, set_hook, take_hook};
use std::path::{Path, PathBuf};
use std::process::{Command, Output};
use std::ptr::null;
use std::sync::{Mutex, Once, OnceLock, PoisonError};

/// 标准输出里的这个记号表示子进程里的检查全部做完。
const DONE: &str = "mll-ok";
const CHILD: &str = "MLL_POLICY_CHILD";

/// 练习代码最近一次 panic 的位置和原文，写成一行。
static CRASH: Mutex<String> = Mutex::new(String::new());

fn watch_crashes() {
    static HOOK: Once = Once::new();
    HOOK.call_once(|| {
        let previous = take_hook();
        set_hook(Box::new(move |info| {
            let text = info.to_string();
            if let Some(crash) = crashes(&text).pop() {
                *CRASH.lock().unwrap_or_else(PoisonError::into_inner) = crash;
            }
            previous(info);
        }));
    });
}

/// 从 panic 的输出里找出发生在 src/ 下的几次，每次一行：位置和原文。
fn crashes(text: &str) -> Vec<String> {
    let mut found = Vec::new();
    let mut lines = text.lines().peekable();
    while let Some(line) = lines.next() {
        let Some((_, place)) = line.split_once("panicked at src/") else {
            continue;
        };
        // 计数分配器也在 src/ 里编译，它不是练习代码。
        if place.starts_with("mll_meter.rs") {
            continue;
        }
        let mut message = Vec::new();
        while let Some(next) = lines.next_if(|next| {
            !next.is_empty()
                && !["note:", "thread ", "fatal runtime error"]
                    .iter()
                    .any(|start| next.starts_with(start))
        }) {
            message.push(next.trim());
        }
        let place = place.trim_end_matches(':');
        found.push(format!("src/{place}：{}", message.join(" ")));
    }
    found
}

fn expect<T: Debug + PartialEq>(description: &str, expected: T, actual: impl FnOnce() -> T) {
    watch_crashes();
    match catch_unwind(AssertUnwindSafe(actual)) {
        Ok(actual) if actual == expected => {}
        Ok(actual) => panic!("{description}\n期望：{expected:?}\n实际：{actual:?}"),
        Err(_) => {
            let crash = CRASH.lock().unwrap_or_else(PoisonError::into_inner);
            panic!("{description}\n期望：{expected:?}\n实际：发生了 panic，{crash}")
        }
    }
}

#[test]
fn looks_up_by_full_key() {
    for (key, limit) in [
        ("travel/expense-policy@v1", 500),
        ("travel/expense-policy@v2", 650),
        ("finance/expense-policy@v2", 900),
    ] {
        expect(&format!("查询 {key} 的上限不对"), Ok(limit), || {
            lookup_limit(key.as_bytes())
        });
    }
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
fn checks_length_then_encoding() {
    expect("65 字节应该拒绝", Err(PolicyError::TooLong), || {
        lookup_limit(&[b'a'; 65])
    });
    expect(
        "22 个「差」共有 66 字节，应该拒绝",
        Err(PolicyError::TooLong),
        || lookup_limit("差".repeat(22).as_bytes()),
    );
    expect(
        "又超长又含坏字节时，应先报告长度错误",
        Err(PolicyError::TooLong),
        || lookup_limit(&[0xff; 65]),
    );
    for bytes in [&[0xff][..], &[0xe6, 0x97][..]] {
        expect(
            "坏字节或截断的中文需要报告编码错误",
            Err(PolicyError::InvalidUtf8),
            || lookup_limit(bytes),
        );
    }
    for (label, bytes) in [
        ("刚好 64 字节", &[b'a'; 64][..]),
        ("合法的中文键", "travel/差旅制度@v2".as_bytes()),
    ] {
        expect(
            &format!("{label}应进入制度匹配"),
            Err(PolicyError::UnknownPolicy),
            || lookup_limit(bytes),
        );
    }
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
    expect("长度以外的字节不应被读取", Ok(650), || {
        // SAFETY: 指针和长度都在 packet 的范围内，字节保持有效且不修改。
        unsafe { lookup_raw(packet.as_ptr(), packet.len() - 1) }
    });
}

#[test]
fn bounds_raw_borrow() {
    in_child(
        "bounds_raw_borrow",
        "调用原始字节入口",
        "先处理空输入、空指针和长度，只对有效的地址和长度借用字节",
        raw_checks,
    );
}

#[test]
#[cfg_attr(
    not(unix),
    ignore = "这个系统上不检查：要用 dlopen 从动态库里按名字找函数，只有 macOS 和 Linux 有"
)]
fn hands_over_c_labels() {
    let library = plain_library();
    in_child(
        "hands_over_c_labels",
        "调用 policy_label_new 和 policy_label_free ",
        "交出的文字由 CString::into_raw 转交，收回时用 CString::from_raw，每块只释放一次",
        || c_interface::labels(library),
    );
}

#[test]
#[cfg_attr(
    not(unix),
    ignore = "这个系统上不检查：要用 dlopen 从动态库里按名字找函数，只有 macOS 和 Linux 有"
)]
fn stops_panics_at_boundary() {
    let library = plain_library();
    in_child(
        "stops_panics_at_boundary",
        "用 policy_label_new 查询会 panic 的坏记录",
        "panic 在函数里被接住，返回空指针",
        || c_interface::broken_record(library),
    );
    run_node("panics", "在 Node 里查询会 panic 的坏记录");
}

#[test]
fn returns_values_to_node() {
    run_node("values", "在 Node 里查询制度上限");
}

#[test]
fn throws_errors_in_node() {
    run_node("errors", "把不合法的参数传给 lookupLimit");
}

#[test]
fn owns_policy_handles() {
    run_node("handles", "打开、关闭和回收制度句柄");
}

#[test]
fn returns_limits_from_handles() {
    run_node("limits", "用 policyLimit 读句柄的上限");
}

/// 有些错误会直接中止进程。放进子进程执行，其余判题仍能给出结果。
fn in_child(test: &str, action: &str, expected: &str, checks: impl FnOnce()) {
    if env::var_os(CHILD).is_some() {
        checks();
        println!("\n{DONE}");
        // 余下的检查归父进程，子进程到此为止。
        std::process::exit(0);
    }
    let output = Command::new(prepared(env::current_exe(), "找到判题程序"))
        .args(["--exact", test, "--nocapture"])
        .env(CHILD, "1")
        .env("RUST_BACKTRACE", "0")
        .output();
    report(&prepared(output, "再次启动判题程序"), action, expected);
}

fn run_node(mode: &str, action: &str) {
    let addon = node_addon();
    let output = Command::new("node")
        .arg("--expose-gc")
        .arg("tests/support/node-probe.mjs")
        .args([addon, meter_addon()])
        .arg(mode)
        .env("RUST_BACKTRACE", "0")
        .output();
    let expected = "Node 进程正常运行到最后";
    report(&prepared(output, "启动 Node"), action, expected);
}

fn report(output: &Output, action: &str, expected: &str) {
    let stdout = String::from_utf8_lossy(&output.stdout);
    if output.status.success() && stdout.lines().any(|line| line == DONE) {
        return;
    }
    let stderr = String::from_utf8_lossy(&output.stderr);
    let text = format!("{stdout}\n{stderr}");
    let lines: Vec<&str> = text.lines().collect();
    if let Some(start) = lines
        .windows(3)
        .rposition(|part| part[1].starts_with("期望：") && part[2].starts_with("实际："))
    {
        // 坏记录的 panic 是题目安排的，不算进来。
        let crash = crashes(&stderr)
            .into_iter()
            .rfind(|crash| !crash.starts_with("src/fixture.rs"));
        let shown = lines[start..start + 3].join("\n");
        let note = crash
            .filter(|crash| !shown.contains(crash))
            .map_or(String::new(), |crash| {
                format!("\n运行中练习代码 panic 过：\n{crash}")
            });
        panic!("{shown}{note}");
    }
    let reason = lines
        .iter()
        .find_map(|line| line.strip_prefix("mll-memory: "))
        .map(str::to_owned)
        .or_else(|| {
            let crash = crashes(&stderr).pop()?;
            let crossed = stderr.contains("panic in a function that cannot unwind");
            let why = if crossed {
                "。它没有在函数里被接住，越过了 extern \"C\" 的边界，Rust 只能中止进程"
            } else if stderr.contains("failed to initiate panic") {
                "。它没有在函数里被接住，外面也没有能接住它的 Rust 代码，Rust 只能中止进程"
            } else {
                ""
            };
            Some(format!("在这之前发生过 panic，{crash}{why}"))
        })
        .unwrap_or_else(|| "没有留下说明，可能是读写了无效的地址".to_owned());
    panic!(
        "{action}时，进程被中止了\n期望：{expected}\n实际：{}。{reason}",
        output.status
    );
}

fn prepared<T, E: std::fmt::Display>(result: Result<T, E>, purpose: &str) -> T {
    result.unwrap_or_else(|error| panic!("判题准备失败：{purpose}\n期望：准备成功\n实际：{error}"))
}

/// 复制一份练习，在 lib.rs 末尾接上计数分配器。读者的代码仍在原来的行号上。
fn metered_crate() -> &'static Path {
    static DIR: OnceLock<PathBuf> = OnceLock::new();
    DIR.get_or_init(|| {
        let here = prepared(env::current_dir(), "找到练习副本");
        let dir = here.join("mll-build");
        prepared(copy(&here.join("src"), &dir.join("src")), "复制 src");
        for name in ["Cargo.toml", "Cargo.lock", "build.rs"] {
            prepared(fs::copy(here.join(name), dir.join(name)), name);
        }
        let entry = dir.join("src/lib.rs");
        let source = prepared(fs::read_to_string(&entry), "读取 src/lib.rs");
        let source = format!("{source}\n#[path = \"mll_meter.rs\"]\nmod mll_meter;\n");
        prepared(fs::write(&entry, source), "写入 src/lib.rs");
        let meter = here.join("tests/support/meter.rs");
        prepared(
            fs::copy(meter, dir.join("src/mll_meter.rs")),
            "复制计数分配器",
        );
        dir
    })
}

fn copy(from: &Path, to: &Path) -> std::io::Result<()> {
    fs::create_dir_all(to)?;
    for entry in fs::read_dir(from)? {
        let entry = entry?;
        let target = to.join(entry.file_name());
        if entry.file_type()?.is_dir() {
            copy(&entry.path(), &target)?;
        } else {
            fs::copy(entry.path(), target)?;
        }
    }
    Ok(())
}

fn build(target: &str, features: &[&str], file: &str) -> PathBuf {
    let dir = metered_crate();
    let out = dir.join(target);
    let output = Command::new(env::var_os("CARGO").unwrap_or_else(|| "cargo".into()))
        .current_dir(dir)
        .env_remove("CARGO_BUILD_BUILD_DIR")
        .args(["build", "--locked", "--lib", "--color", "never", "--quiet"])
        .arg("--target-dir")
        .arg(&out)
        .args(features)
        .output();
    let output = prepared(output, "启动 Cargo");
    if !output.status.success() {
        let diagnostics = String::from_utf8_lossy(&output.stderr);
        let first = diagnostics
            .find("error")
            .map_or("", |at| &diagnostics[at..]);
        panic!(
            "原生模块编译没有通过，按诊断里的文件和行号改\n期望：{file} 编译成功\n实际：\n{}",
            first.trim()
        );
    }
    out.join("debug").join(format!(
        "{}policy_native{}",
        env::consts::DLL_PREFIX,
        env::consts::DLL_SUFFIX
    ))
}

fn plain_library() -> &'static OsStr {
    static LIBRARY: OnceLock<PathBuf> = OnceLock::new();
    // 子进程里只取路径，父进程已经编译好了。
    LIBRARY
        .get_or_init(|| match env::var_os("MLL_POLICY_LIBRARY") {
            Some(path) => path.into(),
            None => {
                let path = build("plain", &[], "src/lib.rs");
                // SAFETY: 判题固定用一条测试线程，此时没有别的线程在读写环境变量。
                unsafe { env::set_var("MLL_POLICY_LIBRARY", &path) };
                path
            }
        })
        .as_os_str()
}

fn node_addon() -> &'static OsStr {
    static ADDON: OnceLock<PathBuf> = OnceLock::new();
    ADDON
        .get_or_init(|| build("node", &["--features", "node-addon"], "src/node.rs"))
        .as_os_str()
}

fn meter_addon() -> &'static OsStr {
    static ADDON: OnceLock<PathBuf> = OnceLock::new();
    ADDON
        .get_or_init(|| {
            let out = metered_crate().join("meter-addon");
            let mut rustc = Command::new(env::var_os("RUSTC").unwrap_or_else(|| "rustc".into()));
            rustc.args([
                "--edition=2024",
                "--crate-type=cdylib",
                "--crate-name=meter",
            ]);
            if cfg!(target_os = "macos") {
                rustc.arg("-Clink-arg=-Wl,-undefined,dynamic_lookup");
            }
            let output = rustc
                .arg("tests/support/meter-addon.rs")
                .arg("-o")
                .arg(&out)
                .output();
            let output = prepared(output, "启动 rustc");
            if !output.status.success() {
                let error = String::from_utf8_lossy(&output.stderr).into_owned();
                prepared(Err(error), "编译计数模块")
            }
            out
        })
        .as_os_str()
}

/// 像别的语言那样使用动态库：按名字找到函数，只用 C 的类型调用。
#[cfg(unix)]
mod c_interface {
    use std::ffi::{CStr, CString, OsStr, c_char, c_int, c_void};
    use std::os::unix::ffi::OsStrExt;
    use std::ptr::null;

    unsafe extern "C" {
        fn dlopen(path: *const c_char, mode: c_int) -> *mut c_void;
        fn dlsym(library: *mut c_void, name: *const c_char) -> *mut c_void;
    }

    type New = unsafe extern "C" fn(*const u8, usize) -> *mut c_char;
    type Free = unsafe extern "C" fn(*mut c_char);

    struct Library {
        new: New,
        free: Free,
        live: extern "C" fn() -> usize,
    }

    fn symbol(library: *mut c_void, name: &CStr) -> *mut c_void {
        // SAFETY: library 由 dlopen 返回，name 以 0 结尾。
        let address = unsafe { dlsym(library, name.as_ptr()) };
        assert!(
            !address.is_null(),
            "动态库里找不到函数 {0}\n期望：{0} 带 #[unsafe(no_mangle)]，按这个名字导出\n实际：没有这个名字",
            name.to_string_lossy()
        );
        address
    }

    fn open(path: &OsStr) -> Library {
        let path = CString::new(path.as_bytes()).unwrap();
        // SAFETY: 路径以 0 结尾。三个函数的签名和练习里声明的一致。
        unsafe {
            let library = dlopen(path.as_ptr(), 2);
            assert!(
                !library.is_null(),
                "打不开动态库\n期望：成功打开\n实际：失败"
            );
            Library {
                new: std::mem::transmute::<*mut c_void, New>(symbol(library, c"policy_label_new")),
                free: std::mem::transmute::<*mut c_void, Free>(symbol(
                    library,
                    c"policy_label_free",
                )),
                live: std::mem::transmute::<*mut c_void, extern "C" fn() -> usize>(symbol(
                    library,
                    c"mll_live_blocks",
                )),
            }
        }
    }

    impl Library {
        fn label(&self, key: &str) -> *mut c_char {
            // SAFETY: 地址和长度来自活着的 &str。
            unsafe { (self.new)(key.as_ptr(), key.len()) }
        }
    }

    fn read(label: *const c_char) -> String {
        if label.is_null() {
            return "空指针".to_owned();
        }
        // 最多看 64 字节，没有结尾的 0 也不会一直读下去。
        let mut bytes = Vec::new();
        for index in 0..64 {
            // SAFETY: 判题的分配器不归还内存，已经释放的地址也仍可读。
            match unsafe { label.add(index).read() } {
                0 => break,
                byte => bytes.push(byte as u8),
            }
        }
        if bytes.iter().all(|&byte| byte == 0xDD) && !bytes.is_empty() {
            return "这块内存在返回之前就已经释放了，指针是悬垂的".to_owned();
        }
        format!("{:?}", String::from_utf8_lossy(&bytes))
    }

    fn check(what: &str, expected: &str, actual: String) {
        let expected = format!("{expected:?}");
        assert!(
            actual == expected,
            "{what}\n期望：{expected}\n实际：{actual}"
        );
    }

    pub fn labels(path: &OsStr) {
        let library = open(path);
        let travel = "travel/expense-policy@v2";
        let label = library.label(travel);
        check("差旅 v2 的文字不对", "每晚 650 元", read(label));
        // SAFETY: 释放的都是刚拿到的指针，每个一次。空指针由约定允许。
        unsafe {
            (library.free)(label);
            (library.free)(std::ptr::null_mut());
        }
        let before = (library.live)();
        for (what, label) in [
            ("查询没有的制度", library.label("travel/expense-policy@v3")),
            // SAFETY: 空地址属于 lookup_raw 约定里的可检查分支。
            ("地址为空、长度为 1", unsafe {
                (library.new)(null(), 1)
            }),
        ] {
            assert!(
                label.is_null(),
                "{what}时，policy_label_new 返回了一个地址\n期望：空指针\n实际：{}",
                read(label)
            );
        }
        let first = library.label(travel);
        let second = library.label(travel);
        let finance = library.label("finance/expense-policy@v2");
        check("差旅 v2 的文字不对", "每晚 650 元", read(first));
        check("财务 v2 的文字不对", "每晚 900 元", read(finance));
        assert!(
            first != second,
            "查两次得到同一个地址\n期望：每次交出一份独立的文字，调用方分别交回\n实际：两次都是同一个地址"
        );
        // SAFETY: 这份文字归调用方，可以改写。
        unsafe { first.write(b'?' as c_char) };
        check(
            "改写第一份文字后，第二份也变了",
            "每晚 650 元",
            read(second),
        );
        for label in [first, second, finance] {
            // SAFETY: 三个指针各交回一次。
            unsafe { (library.free)(label) };
        }
        let after = (library.live)();
        assert!(
            after == before,
            "三份文字都交给 policy_label_free 了，内存没有全部释放\n期望：和调用前一样，还有 {before} 块\n实际：还有 {after} 块"
        );
    }

    pub fn broken_record(path: &OsStr) {
        let library = open(path);
        let label = library.label("travel/expense-policy@v0");
        assert!(
            label.is_null(),
            "坏记录也交出了一段文字\n期望：接住 panic，返回空指针\n实际：{}",
            read(label)
        );
        let next = library.label("travel/expense-policy@v2");
        check("panic 之后再查差旅 v2，结果不对", "每晚 650 元", read(next));
    }
}

/// 别的系统上两条用例都跳过，这里只让判题能编译。
#[cfg(not(unix))]
mod c_interface {
    use std::ffi::OsStr;

    pub fn labels(_: &OsStr) {
        unreachable!("这个系统上不检查");
    }

    pub fn broken_record(_: &OsStr) {
        unreachable!("这个系统上不检查");
    }
}
