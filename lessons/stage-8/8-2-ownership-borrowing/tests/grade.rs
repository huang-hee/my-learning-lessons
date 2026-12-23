use std::env;
use std::fs::{self, File};
use std::path::{Path, PathBuf};
use std::process::{Command, Output};
use std::sync::OnceLock;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

/// 超过这个字节数的内存申请才计数，日常打印用的小缓冲区不算。
const LARGE: usize = 40_000;
/// 长文本用汉字：总字节数超过 LARGE，字符数又不超过 Windows 命令行的上限。
const LONG_CHARS: usize = 20_000;
const MARK: &str = "<mll-large-alloc>";

/// 调用练习函数的程序入口。练习文件作为独立模块引用，不和判题代码拼在同一个文件里报错。
/// 每次申请大块内存就计数，并往标准错误写一个记号。
const PROBE_ROOT: &str = r##"
use std::alloc::{GlobalAlloc, Layout, System};
use std::io::Write;
use std::sync::atomic::{AtomicUsize, Ordering};

struct Counting;
static LARGE: AtomicUsize = AtomicUsize::new(0);
unsafe impl GlobalAlloc for Counting {
    unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
        if layout.size() >= 40_000 {
            LARGE.fetch_add(1, Ordering::Relaxed);
            let _ = std::io::stderr().write_all(b"<mll-large-alloc>");
        }
        unsafe { System.alloc(layout) }
    }
    unsafe fn dealloc(&self, pointer: *mut u8, layout: Layout) {
        unsafe { System.dealloc(pointer, layout) }
    }
}
#[global_allocator]
static ALLOCATOR: Counting = Counting;

#[allow(warnings)]
#[path = "exercises/@FILE@.rs"]
mod exercise;

pub fn mll_large() -> usize {
    LARGE.load(Ordering::Relaxed)
}
/// 留足空位，末尾追加几个字不需要扩容。
pub fn mll_text(content: &str) -> String {
    let mut text = String::with_capacity(content.len() + 64);
    text.push_str(content);
    text
}
/// 长文本整段写进说明没法读，只留两端。
pub fn mll_brief(text: &str) -> String {
    if text.chars().count() <= 60 {
        return format!("{text:?}");
    }
    let head: String = text.chars().take(12).collect();
    let tail: String = text.chars().skip(text.chars().count() - 12).collect();
    format!("{:?}（共 {} 字节）", format!("{head}……{tail}"), text.len())
}
pub fn mll_expect(ok: bool, what: &str, input: &str, expected: &str, actual: &str) {
    if !ok {
        let message = format!("{what}\n调用时传入：{}\n期望：{expected}\n实际：{actual}", mll_brief(input));
        std::fs::write("mll-result", message).unwrap();
        std::process::exit(0);
    }
}

fn main() -> std::process::ExitCode {
    if std::env::var_os("MLL_GRADE_CALL").is_none() {
        return std::process::Termination::report(exercise::mll_main());
    }
    for input in std::env::args().skip(1) {
        exercise::mll_call(&input);
    }
    std::fs::write("mll-result", "").unwrap();
    std::process::ExitCode::SUCCESS
}
"##;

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

fn rustc(temp: &Path, args: &[&str]) -> Output {
    let rustc = env::var_os("RUSTC").unwrap_or_else(|| "rustc".into());
    setup(
        Command::new(rustc)
            .current_dir(temp)
            .args(["--edition=2024", "--color", "never"])
            .args(args)
            .output(),
        "启动 rustc，请检查 Rust 工具链是否可用",
    )
}

/// 原样编译一次练习文件，读者看到的行号、源码都来自自己的文件。返回编译器的警告。
fn compile_as_written(path: &str, source: &str, temp: &Path, goal: &str) -> String {
    setup(
        fs::create_dir_all(temp.join("exercises")),
        "创建临时编译目录",
    );
    setup(fs::write(temp.join(path), source), "写入练习的临时副本");
    let compiled = rustc(
        temp,
        &[
            "-F",
            "unsafe_code",
            "--force-warn",
            "dead_code",
            "--emit=metadata",
            "-o",
            "check.rmeta",
            path,
        ],
    );
    let diagnostics = String::from_utf8_lossy(&compiled.stderr).trim().to_owned();
    if compiled.status.success() {
        return diagnostics;
    }
    let only_unsafe = diagnostics.contains("-F unsafe-code") && !diagnostics.contains("error[E");
    if only_unsafe {
        panic!(
            "{path} 用 unsafe 关掉了借用检查，这一题要练的东西就跳过了。{goal}\n期望：不用 unsafe，按借用规则写\n实际：\n{diagnostics}"
        );
    }
    panic!(
        "{path} 编译失败，按诊断中的位置核对类型和所有权\n期望：该练习独立编译成功\n实际：\n{diagnostics}"
    );
}

/// 把练习文件当成一个模块，编译出可以直接调用其中函数的程序。
/// calls 是几种都算正确的调用写法，一种都编译不过，说明函数的签名变了。
fn build_probe(file: &str, source: &str, calls: &[&str], temp: &Path) -> Option<PathBuf> {
    let dir = temp.join("probe");
    setup(
        fs::create_dir_all(dir.join("exercises")),
        "创建临时编译目录",
    );
    setup(
        fs::write(dir.join("main.rs"), PROBE_ROOT.replace("@FILE@", file)),
        "写入判题程序",
    );
    let name = format!("run{}", env::consts::EXE_SUFFIX);
    let mut last = String::new();
    for call in calls {
        // 只有上面原样编译通过之后才走到这里，追加的几行不会混进读者看到的诊断
        // main 可以没有返回值，也可以返回 Result、ExitCode
        let module = format!(
            "{source}\npub fn mll_main() -> impl std::process::Termination {{ main() }}\npub fn mll_call(mll_input: &str) {{\n    use crate::{{mll_brief, mll_expect, mll_large, mll_text}};\n    {call}\n}}\n"
        );
        setup(
            fs::write(dir.join(format!("exercises/{file}.rs")), module),
            "写入练习的临时副本",
        );
        let compiled = rustc(&dir, &["main.rs", "-o", &name]);
        if compiled.status.success() {
            return Some(dir.join(&name));
        }
        last = String::from_utf8_lossy(&compiled.stderr).into_owned();
    }
    if env::var_os("MLL_GRADE_DEBUG").is_some() {
        eprintln!("{last}");
    }
    None
}

/// 去掉注释、字符串和字符之后，源码里剩下的名字和符号，带行号。
fn tokens(source: &str) -> Vec<(usize, String)> {
    let chars: Vec<char> = source.chars().collect();
    let at = |index: usize| chars.get(index).copied().unwrap_or('\0');
    let word = |c: char| c.is_alphanumeric() || c == '_';
    let (mut found, mut index, mut line) = (Vec::new(), 0, 1);
    while index < chars.len() {
        let start = index;
        let c = at(index);
        if c == '/' && at(index + 1) == '/' {
            while index < chars.len() && at(index) != '\n' {
                index += 1;
            }
        } else if c == '/' && at(index + 1) == '*' {
            let mut depth = 0;
            while index < chars.len() {
                match (at(index), at(index + 1)) {
                    ('/', '*') => (depth, index) = (depth + 1, index + 2),
                    ('*', '/') => (depth, index) = (depth - 1, index + 2),
                    _ => index += 1,
                }
                if depth == 0 {
                    break;
                }
            }
        } else if c == '"' {
            index += 1;
            while index < chars.len() && at(index) != '"' {
                index += if at(index) == '\\' { 2 } else { 1 };
            }
            index += 1;
        } else if c == '\'' {
            // 'x'、'\n' 是字符，'a 后面没有引号是生命周期
            if at(index + 1) == '\\' {
                index += 3;
                while index < chars.len() && at(index) != '\'' {
                    index += 1;
                }
                index += 1;
            } else if at(index + 2) == '\'' {
                index += 3;
            } else {
                index += 1;
                while word(at(index)) {
                    index += 1;
                }
            }
        } else if word(c) {
            while word(at(index)) {
                index += 1;
            }
            let name: String = chars[start..index].iter().collect();
            let hashes = chars[index..].iter().take_while(|c| **c == '#').count();
            if matches!(name.as_str(), "r" | "br" | "cr") && at(index + hashes) == '"' {
                index += hashes + 1;
                let closed = |from: usize| {
                    at(from) == '"' && (1..=hashes).all(|offset| at(from + offset) == '#')
                };
                while index < chars.len() && !closed(index) {
                    index += 1;
                }
                index += hashes + 1;
            } else {
                found.push((line, name));
            }
        } else {
            if !c.is_whitespace() {
                found.push((line, c.to_string()));
            }
            index += 1;
        }
        let end = index.min(chars.len());
        line += chars[start..end].iter().filter(|c| **c == '\n').count();
    }
    found
}

/// 绕开所有权规则的标准库工具，以及它们各自绕开了什么。
fn detour(tokens: &[(usize, String)]) -> Option<(usize, &str, &'static str)> {
    // 练习里自己定义的同名类型，和标准库的那个没有关系
    let defined = |name: &str| {
        tokens
            .windows(2)
            .any(|pair| matches!(pair[0].1.as_str(), "struct" | "enum") && pair[1].1 == name)
    };
    tokens.iter().enumerate().find_map(|(index, (line, name))| {
        let before = index.checked_sub(1).map_or("", |i| tokens[i].1.as_str());
        if matches!(before, "struct" | "enum" | "fn" | "let" | "mut")
            || (before != ":" && defined(name))
        {
            return None;
        }
        let effect = match name.as_str() {
            "Rc" | "Arc" => "让一份数据有好几个主人，8.8 才会用到",
            "RefCell" | "Cell" | "UnsafeCell" | "OnceCell" | "Mutex" | "RwLock" => {
                "把借用检查推迟到运行时，8.8 才会用到"
            }
            "OnceLock" | "LazyLock" | "LazyCell" => "让值存进去以后随处都能借，不用再想它归谁所有",
            "ManuallyDrop" => "让值不再自动清理",
            "leak" if matches!(before, ":" | ".") => "让这块内存一直不归还",
            _ => return None,
        };
        Some((*line, name.as_str(), effect))
    })
}

struct Finished {
    output: String,
    large_allocs: usize,
}

fn run(binary: &Path, temp: &Path, inputs: &[&str], call: bool, expected: &str) -> Finished {
    // 长文本整段写进说明没法读，只留开头
    let brief = |text: &str| match text.char_indices().nth(120) {
        Some((end, _)) => format!("{:?}……", &text[..end]),
        None => format!("{text:?}"),
    };
    let input_brief = inputs.iter().map(|input| brief(input)).collect::<Vec<_>>();
    let (input_brief, expected) = (input_brief.join("、"), brief(expected));
    let stdout_path = temp.join("stdout");
    let stderr_path = temp.join("stderr");
    let stdout = setup(File::create(&stdout_path), "打开程序输出文件");
    let stderr = setup(File::create(&stderr_path), "打开程序诊断文件");
    let mut command = Command::new(binary);
    command.current_dir(temp).args(inputs);
    // 调用栈里大多是标准库的函数，出错的位置在第一行就有
    command.env_remove("RUST_BACKTRACE");
    if call {
        command.env("MLL_GRADE_CALL", "1");
    }
    let mut child = setup(
        command.stdout(stdout).stderr(stderr).spawn(),
        "启动编译出的练习程序",
    );

    let deadline = Instant::now() + Duration::from_secs(3);
    loop {
        if let Some(status) = setup(child.try_wait(), "读取练习程序退出状态") {
            assert!(
                status.success(),
                "输入 {input_brief} 时，练习程序运行失败\n期望：正常退出并输出 {expected}\n实际：{status}\n{}",
                setup(fs::read_to_string(stderr_path), "读取练习程序诊断")
                    .replace(MARK, "")
                    .trim()
            );
            let stderr = setup(fs::read_to_string(stderr_path), "读取练习程序诊断");
            return Finished {
                output: setup(fs::read_to_string(stdout_path), "读取练习程序输出"),
                large_allocs: stderr.matches(MARK).count(),
            };
        }
        if Instant::now() >= deadline {
            let _ = child.kill();
            let _ = child.wait();
            panic!(
                "输入 {input_brief} 时，练习程序运行超时\n期望：正常退出并输出 {expected}\n实际：3 秒内尚未退出"
            );
        }
        std::thread::sleep(Duration::from_millis(10));
    }
}

/// 只把参数读进来、不做别的事的程序，要申请几次大块内存。系统不同，次数也不同。
fn baseline(input: &str) -> usize {
    static COUNT: OnceLock<usize> = OnceLock::new();
    *COUNT.get_or_init(|| {
        let temp = TempDir::new("baseline");
        let source = r#"fn main() { println!("{}", std::env::args().nth(1).unwrap().len()); }"#;
        let binary = build_probe("00_baseline", source, &[""], &temp.0).unwrap_or_else(|| {
            panic!("判题准备失败：编译基准程序\n期望：编译成功\n实际：编译失败")
        });
        run(&binary, &temp.0, &[input], false, "字节数").large_allocs
    })
}

/// 允许在读入参数之外再申请几次大块内存。
#[derive(Clone, Copy)]
enum Copies {
    /// 只读：借用就够，一次也不需要
    ReadOnly,
    /// 在原文后面追加：放不下时扩容一次
    Append,
    /// 本来就要两份独立的文本
    Independent,
}

/// 要直接调用的练习函数。
struct Function {
    name: &'static str,
    /// 几种都算正确的调用写法。里面的 mll_input 是判题传入的文本
    calls: &'static [&'static str],
    /// 签名对不上时，说明参数和返回值该怎么写
    signature: &'static str,
}

struct Exercise {
    file: &'static str,
    inputs: &'static [&'static str],
    hint: &'static str,
    /// 这一题要练什么
    goal: &'static str,
    copies: Copies,
    function: Option<Function>,
}

const IDENTITIES: &[&str] = &["travel/expense-policy", "差旅/住宿/补充"];

fn quoted_lines(output: &str) -> String {
    output
        .lines()
        .map(|line| format!("{line:?}"))
        .collect::<Vec<_>>()
        .join("\n")
}

impl Exercise {
    fn check(&self, expected_output: impl Fn(&str) -> String) {
        let (file, goal) = (self.file, self.goal);
        let temp = TempDir::new(file);
        let path = format!("exercises/{file}.rs");
        let source = setup(
            fs::read_to_string(Path::new(env!("CARGO_MANIFEST_DIR")).join(&path)),
            "读取练习源码",
        );
        let warnings = compile_as_written(&path, &source, &temp.0, goal);
        let tokens = tokens(&source);
        if let Some((line, name, effect)) = detour(&tokens) {
            panic!(
                "{path} 第 {line} 行用了 {name}，绕开了这一题要练的东西。{goal}\n期望：只用所有权和借用完成\n实际：{name} {effect}"
            );
        }

        let calls = self.function.as_ref().map_or(&[""][..], |f| f.calls);
        let Some(binary) = build_probe(file, &source, calls, &temp.0) else {
            let function = self.function.as_ref().expect("只有练习函数会改签名");
            let actual = tokens
                .windows(2)
                .find(|pair| pair[0].1 == "fn" && pair[1].1 == function.name)
                .and_then(|pair| Some((pair[0].0, source.lines().nth(pair[0].0 - 1)?)))
                .map_or(
                    format!("文件里没有函数 {}", function.name),
                    |(line, text)| format!("第 {line} 行是 {}", text.trim()),
                );
            panic!(
                "{path} 里函数 {} 的参数或返回值和这一题要练的不一样。{goal}\n期望：{}\n实际：{actual}",
                function.name, function.signature,
            );
        };
        if let Some(function) = &self.function {
            let name = function.name;
            assert!(
                !warnings.contains(&format!("function `{name}` is never used")),
                "{path} 的 main 没有调用 {name}，打印的内容是另外拼出来的。{goal}\n期望：main 调用 {name}，再打印处理后的文本\n实际：编译器提示 function `{name}` is never used"
            );
        }

        for input in self.inputs {
            let expected = expected_output(input);
            let output = run(&binary, &temp.0, &[input], false, &expected).output;
            assert!(
                output.lines().eq(expected.lines()),
                "{path} 输入 {input:?} 时输出不符。{}\n期望：\n{}\n实际：\n{}",
                self.hint,
                quoted_lines(&expected),
                quoted_lines(&output),
            );
        }

        // 两端留空白、中间有斜杠，每道题的结果都仍是一整段长文本
        let long = format!(" 差旅/{} ", "宿".repeat(LONG_CHARS));
        assert!(long.len() > LARGE);
        if self.function.is_some() {
            let inputs: Vec<&str> = self.inputs.iter().copied().chain([long.as_str()]).collect();
            run(&binary, &temp.0, &inputs, true, "函数正常返回");
            let failure = setup(
                fs::read_to_string(temp.0.join("mll-result")),
                "读取函数的调用结果",
            );
            assert!(failure.is_empty(), "{path}：{failure}");
        }

        let extra = match self.copies {
            Copies::ReadOnly => 0,
            Copies::Append => 1,
            Copies::Independent => return,
        };
        let allowed = baseline(&long) + extra;
        let expected = expected_output(&long);
        let finished = run(&binary, &temp.0, &[&long], false, &expected);
        assert!(
            finished.output.lines().eq(expected.lines()),
            "{path} 遇到 {} 字节的长文本时输出不符。{}\n期望：{} 字节的输出\n实际：{} 字节的输出",
            long.len(),
            self.hint,
            expected.len(),
            finished.output.trim_end().len(),
        );
        assert!(
            finished.large_allocs <= allowed,
            "{path} 输出正确，但另存了整份文本。{goal}\n期望：{}。clone、to_string、format!、collect 都会另存一份，要打印就把引用直接交给 println!\n实际：用 {} 字节的文本运行，多申请了 {} 次能装下整份文本的内存",
            match self.copies {
                Copies::ReadOnly => "只借用原来的文本",
                _ => "直接在原来的文本后面追加",
            },
            long.len(),
            finished.large_allocs - allowed,
        );
    }
}

#[test]
fn alias_keeps_input() {
    Exercise {
        file: "01_reuse",
        inputs: IDENTITIES,
        hint: "请核对打印的内容和顺序",
        goal: "这一题要练的是：reader 只用来读，让它借用 input",
        copies: Copies::ReadOnly,
        function: None,
    }
    .check(|input| format!("第一次：{input}\n第二次：{input}"));
}

#[test]
fn length_keeps_input() {
    Exercise {
        file: "02_length",
        inputs: IDENTITIES,
        hint: "请核对打印的内容和顺序",
        goal: "这一题要练的是：函数只读时把参数写成借用，调用方不用交出文本再要回来",
        copies: Copies::ReadOnly,
        function: Some(Function {
            name: "byte_count",
            calls: &[r#"
    let text = mll_text(mll_input);
    let before = mll_large();
    let bytes = byte_count(&text).to_string();
    let extra = mll_large() - before;
    mll_expect(bytes == text.len().to_string(), "byte_count 返回的字节数不对，它要数的是传进来的文本", mll_input, &text.len().to_string(), &bytes);
    mll_expect(extra == 0, "byte_count 另存了整份文本，数字节只要借用", mll_input, "不另存", &format!("多申请了 {extra} 次能装下整份文本的内存"));
"#],
            signature: "只读的参数写成借用，fn byte_count(identity: &str) -> usize",
        }),
    }
    .check(|input| format!("字节数：{}\n原文：{input}", input.len()));
}

#[test]
fn edit_updates_input() {
    Exercise {
        file: "03_edit",
        inputs: IDENTITIES,
        hint: "请核对打印的内容和顺序",
        goal: "这一题要练的是：把 &mut input 借给函数，让它直接改调用方的文本",
        copies: Copies::Append,
        function: Some(Function {
            name: "add_version",
            calls: &[r#"
    let mut text = mll_text(mll_input);
    let before = mll_large();
    add_version(&mut text);
    let extra = mll_large() - before;
    let expected = format!("{mll_input}/v2");
    mll_expect(text == expected, "add_version 返回之后，调用方的文本没有按要求改好", mll_input, &mll_brief(&expected), &mll_brief(&text));
    mll_expect(extra == 0, "add_version 另造了一份文本，拿到可变借用后直接在原文上 push_str", mll_input, "不另存", &format!("多申请了 {extra} 次能装下整份文本的内存"));
"#],
            signature: "要改调用方的文本，参数写成可变借用，fn add_version(identity: &mut String)",
        }),
    }
    .check(|input| format!("更新：{input}/v2"));
}

#[test]
fn draft_preserves_published() {
    Exercise {
        file: "04_draft",
        inputs: IDENTITIES,
        hint: "请核对打印的内容和顺序",
        goal: "这一题要练的是：草稿和已发布的身份以后内容不同，给草稿一份自己的 String",
        copies: Copies::Independent,
        function: Some(Function {
            name: "make_draft",
            calls: &[
                r#"
    let text = mll_text(mll_input);
    let draft: String = make_draft(text.clone());
    let expected = format!("{mll_input}/v2");
    mll_expect(draft == expected, "make_draft 返回的草稿不对", mll_input, &mll_brief(&expected), &mll_brief(&draft));
"#,
                r#"
    let text = mll_text(mll_input);
    let draft: String = make_draft(&text);
    let expected = format!("{mll_input}/v2");
    mll_expect(draft == expected, "make_draft 返回的草稿不对", mll_input, &mll_brief(&expected), &mll_brief(&draft));
"#,
            ],
            signature: "返回一份独立的 String，参数写成 String 或 &str 都可以，例如 fn make_draft(published: String) -> String",
        }),
    }
    .check(|input| format!("已发布：{input}\n草稿：{input}/v2"));
}

#[test]
fn edits_run_in_order() {
    Exercise {
        file: "05_sequence",
        inputs: IDENTITIES,
        hint: "请核对打印的内容和顺序",
        goal: "这一题要练的是：两次修改用同一份文本，前一个可变借用用完，再开始后一个",
        copies: Copies::Append,
        function: Some(Function {
            name: "add_marks",
            calls: &[r#"
    let mut text = mll_text(mll_input);
    let before = mll_large();
    add_marks(&mut text);
    let extra = mll_large() - before;
    let expected = format!("{mll_input}/v2/复核");
    mll_expect(text == expected, "add_marks 返回之后，调用方的文本没有按顺序留下两次修改", mll_input, &mll_brief(&expected), &mll_brief(&text));
    mll_expect(extra == 0, "add_marks 另造了一份文本，两次修改都直接在原文上 push_str", mll_input, "不另存", &format!("多申请了 {extra} 次能装下整份文本的内存"));
"#],
            signature: "要改调用方的文本，参数写成可变借用，fn add_marks(identity: &mut String)",
        }),
    }
    .check(|input| format!("更新：{input}/v2/复核"));
}

#[test]
fn preview_finishes_before_edit() {
    Exercise {
        file: "06_preview",
        inputs: IDENTITIES,
        hint: "请核对打印的内容和顺序",
        goal: "这一题要练的是：预览是共享借用，先打印完，再修改原文",
        copies: Copies::Append,
        function: Some(Function {
            name: "publish",
            calls: &[r#"
    let mut text = mll_text(mll_input);
    let before = mll_large();
    publish(&mut text);
    let extra = mll_large() - before;
    let expected = format!("{mll_input}/v2");
    mll_expect(text == expected, "publish 返回之后，调用方的文本没有按要求改好", mll_input, &mll_brief(&expected), &mll_brief(&text));
    mll_expect(extra == 0, "publish 另存了整份文本。预览在修改之前直接打印，不必为它留副本", mll_input, "不另存", &format!("多申请了 {extra} 次能装下整份文本的内存"));
"#],
            signature: "要改调用方的文本，参数写成可变借用，fn publish(identity: &mut String)",
        }),
    }
    .check(|input| format!("预览：{input}\n更新：{input}/v2"));
}

#[test]
fn slice_keeps_document() {
    Exercise {
        file: "07_document",
        inputs: &[
            "travel/expense-policy",
            "finance/expense-policy",
            "差旅/住宿/补充",
            "技术文档/部署",
        ],
        hint: "请按当前输入里第一个斜杠的位置切片，保留后面的完整内容",
        goal: "这一题要练的是：文档名是原文里的一段，用切片借出来",
        copies: Copies::ReadOnly,
        function: Some(Function {
            name: "document",
            calls: &[r#"
    let text = mll_text(mll_input);
    let found: &str = document(&text);
    let (_, expected) = text.split_once('/').unwrap();
    mll_expect(found == expected, "document 返回的文档名不对。按当前输入里第一个斜杠的位置切片", mll_input, &mll_brief(expected), &mll_brief(found));
    mll_expect(std::ptr::eq(found, expected), "document 返回的不是原文里的那一段，用切片从参数里借出来", mll_input, "和原文里对应的片段地址相同", "地址不同，内容是另存的一份");
"#],
            signature: "返回借自参数的切片，fn document(identity: &str) -> &str",
        }),
    }
    .check(|input| {
        let (_, document) = input.split_once('/').expect("测试输入包含斜杠");
        format!("文档：{document}")
    });
}

#[test]
fn trim_survives_call() {
    Exercise {
        file: "08_trim",
        inputs: &[
            "  travel/expense-policy  ",
            "\u{3000}finance/住宿\t",
            "   ",
            "   差旅/住宿 补充 \t",
        ],
        hint: "请检查首尾两端的空白是否都已清理，并保留中间的空白和原文",
        goal: "这一题要练的是：返回的切片借自调用方的文本，不借自函数里的局部变量",
        copies: Copies::ReadOnly,
        function: Some(Function {
            name: "clean_identity",
            calls: &[r#"
    let text = mll_text(mll_input);
    let cleaned: &str = clean_identity(&text);
    let expected = text.trim();
    mll_expect(cleaned == expected, "clean_identity 的结果不对，首尾两端的空白都要清理，中间的保留", mll_input, &mll_brief(expected), &mll_brief(cleaned));
    mll_expect(expected.is_empty() || std::ptr::eq(cleaned, expected), "clean_identity 返回的不是原文里的那一段，直接返回 trim 的结果", mll_input, "和原文里对应的片段地址相同", "地址不同，内容是另存的一份");
"#],
            signature: "返回借自参数的切片，fn clean_identity(identity: &str) -> &str",
        }),
    }
    .check(|input| format!("清理：{}\n原文：[{input}]", input.trim()));
}
