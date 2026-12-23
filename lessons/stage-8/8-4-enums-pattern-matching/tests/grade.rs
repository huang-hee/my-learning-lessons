use std::collections::{BTreeMap, HashSet};
use std::env;
use std::fs;
use std::panic::{AssertUnwindSafe, catch_unwind, set_hook, take_hook};
use std::path::{Path, PathBuf};
use std::process::{Command, Output};
use std::sync::{Mutex, MutexGuard, Once, PoisonError};

use lesson_8_4_enums_pattern_matching::{
    DocumentRef, Draft, EventOutcome, TaskEvent, TaskState, transition,
};

use EventOutcome::{Applied, InvalidTransition};
use TaskEvent::{Approve, Reject, Start, Submit};
use TaskState::{Approved, AwaitingReview, Queued, Rejected, Running};

fn draft(library: &str, document: &str, version: u32, nightly_limit: u32) -> Draft {
    Draft {
        source: DocumentRef {
            library: library.to_owned(),
            document: document.to_owned(),
            version,
        },
        nightly_limit,
    }
}

fn sample() -> Draft {
    draft("travel", "expense-policy", 2, 650)
}

fn reason() -> String {
    String::from("需要补充原文依据")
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
    catch_unwind(AssertUnwindSafe(run)).map_err(|_| match crashes().first() {
        Some(crash) => format!("程序 panic 了，停在\n{crash}"),
        None => "程序 panic 了，没有停在练习代码的某一行，可能停在标准库里".to_owned(),
    })
}

fn check(
    previous: TaskState,
    event: TaskEvent,
    expected_state: TaskState,
    expected_outcome: EventOutcome,
) -> TaskState {
    let input = format!("{previous:?} + {event:?}");
    let expected = (expected_state, expected_outcome);
    let actual = run_exercise(|| transition(previous, event)).unwrap_or_else(|crash| {
        panic!("处理 {input} 时程序中断\n期望：返回 {expected:?}\n实际：{crash}");
    });
    if actual != expected {
        panic!("处理 {input} 得到了错误结果\n期望：{expected:?}\n实际：{actual:?}");
    }
    actual.0
}

fn refuse(state: TaskState, event: TaskEvent) -> TaskState {
    check(state.clone(), event, state, InvalidTransition)
}

fn submit(state: TaskState, draft: Draft) -> TaskState {
    check(state, Submit(draft.clone()), AwaitingReview(draft), Applied)
}

#[test]
fn labels_all_states() {
    for draft in [sample(), draft("finance", "lodging", 7, 1812)] {
        let states = [
            (Queued, "待开始"),
            (Running, "核对中"),
            (AwaitingReview(draft.clone()), "待审核"),
            (Approved(draft.clone()), "已批准"),
            (
                Rejected {
                    draft,
                    reason: reason(),
                },
                "已驳回",
            ),
        ];
        for (state, expected) in states {
            let actual = run_exercise(|| state.label()).unwrap_or_else(|crash| {
                panic!("读取 {state:?} 的名称时程序中断\n期望：{expected}\n实际：{crash}");
            });
            if actual != expected {
                panic!("{state:?} 的名称有误\n期望：{expected}\n实际：{actual}");
            }
        }
    }
}

struct TempDir(PathBuf);

impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn prepared<T>(result: std::io::Result<T>, purpose: &str) -> T {
    result.unwrap_or_else(|error| panic!("判题准备失败：{purpose}\n期望：准备成功\n实际：{error}"))
}

/// 把注释、字符串和字符字面量换成空格，字节位置和行号都不变。
/// 下面找函数和 match 时，注释掉的旧代码、文字里的括号都不会算进去。
fn code_only(source: &str) -> String {
    let bytes = source.as_bytes();
    let mut code = bytes.to_vec();
    let mut at = 0;
    while at < bytes.len() {
        let rest = &source[at..];
        let length = if rest.starts_with("//") {
            rest.find('\n').unwrap_or(rest.len())
        } else if rest.starts_with("/*") {
            block_comment(rest)
        } else {
            literal(rest, bytes[..at].last().copied())
        };
        if length == 0 {
            at += rest.chars().next().map_or(1, char::len_utf8);
            continue;
        }
        for byte in &mut code[at..at + length] {
            if *byte != b'\n' {
                *byte = b' ';
            }
        }
        at += length;
    }
    String::from_utf8(code).expect("只替换了完整的字面量")
}

/// 块注释可以嵌套。
fn block_comment(rest: &str) -> usize {
    let (mut depth, mut at) = (0, 0);
    loop {
        let open = rest[at..].find("/*");
        let Some(close) = rest[at..].find("*/") else {
            return rest.len();
        };
        if let Some(open) = open.filter(|open| *open < close) {
            depth += 1;
            at += open + 2;
        } else {
            depth -= 1;
            at += close + 2;
            if depth == 0 {
                return at;
            }
        }
    }
}

/// rest 开头如果是字符串或字符字面量，返回它的长度，否则返回 0。
fn literal(rest: &str, before: Option<u8>) -> usize {
    let in_word = before.is_some_and(|byte| byte.is_ascii_alphanumeric() || byte == b'_');
    let unprefixed = rest.trim_start_matches(['b', 'c']);
    if !in_word && is_raw(unprefixed) {
        let hashes = unprefixed[1..]
            .bytes()
            .take_while(|byte| *byte == b'#')
            .count();
        let start = rest.len() - unprefixed.len() + hashes + 2;
        let end = format!("\"{}", "#".repeat(hashes));
        return rest[start..]
            .find(&end)
            .map_or(rest.len(), |length| start + length + end.len());
    }
    if rest.starts_with('"') {
        return quoted(rest, '"');
    }
    // 单引号也用在生命周期上：'a 后面没有紧跟着的单引号。
    let mut letters = rest.chars();
    if letters.next() == Some('\'')
        && (letters.next() == Some('\\') || letters.next() == Some('\''))
    {
        return quoted(rest, '\'');
    }
    0
}

fn is_raw(text: &str) -> bool {
    text.strip_prefix('r')
        .is_some_and(|text| text.trim_start_matches('#').starts_with('"'))
}

fn quoted(rest: &str, quote: char) -> usize {
    let mut escaped = false;
    for (offset, letter) in rest.char_indices().skip(1) {
        if escaped {
            escaped = false;
        } else if letter == '\\' {
            escaped = true;
        } else if letter == quote {
            return offset + 1;
        }
    }
    rest.len()
}

/// 练习的库源码，路径相对 src。main.rs 不参与下面的检查。
fn library_sources() -> Vec<(PathBuf, String)> {
    fn collect(root: &Path, inside: &Path, found: &mut Vec<(PathBuf, String)>) {
        let purpose = "读取练习的 src 目录";
        for entry in prepared(fs::read_dir(root.join(inside)), purpose) {
            let path = inside.join(prepared(entry, purpose).file_name());
            if root.join(&path).is_dir() {
                collect(root, &path, found);
            } else if path.extension().is_some_and(|kind| kind == "rs")
                && path != Path::new("main.rs")
            {
                let text = prepared(fs::read_to_string(root.join(&path)), "读取练习源码");
                found.push((path, text));
            }
        }
    }
    let mut found = Vec::new();
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("src");
    collect(&root, Path::new(""), &mut found);
    found
}

/// 从 start 往后走，返回第一个满足 stop 的位置。括号和 ::<…> 里面的内容整个跳过。
fn find_outside(text: &str, start: usize, stop: impl Fn(&str) -> bool) -> Option<usize> {
    let (mut depth, mut angles) = (0, 0);
    for (offset, letter) in text[start..].char_indices() {
        let at = start + offset;
        if depth == 0 && angles == 0 && stop(&text[at..]) {
            return Some(at);
        }
        match letter {
            '(' | '[' | '{' => depth += 1,
            ')' | ']' | '}' if depth == 0 => return None,
            ')' | ']' | '}' => depth -= 1,
            '<' if angles > 0 || text[..at].ends_with("::") => angles += 1,
            '>' if angles > 0 && !text[..at].ends_with('-') => angles -= 1,
            _ => {}
        }
    }
    None
}

/// open 处是左花括号，返回配对的右花括号的位置。
fn block_end(text: &str, open: usize) -> usize {
    let close = |rest: &str| rest.starts_with('}');
    find_outside(text, open + 1, close).unwrap_or(text.len())
}

/// text 里独立的单词 word 出现的位置。
fn places_of(text: &str, word: &str) -> Vec<usize> {
    let part = |letter: char| letter.is_alphanumeric() || letter == '_';
    text.match_indices(word)
        .map(|(at, _)| at)
        .filter(|at| !text[..*at].ends_with(part) && !text[at + word.len()..].starts_with(part))
        .collect()
}

fn words(text: &str) -> impl Iterator<Item = &str> {
    text.split(|letter: char| !letter.is_alphanumeric() && letter != '_')
}

struct Function<'a> {
    file: &'a Path,
    first_line: usize,
    last_line: usize,
    name: &'a str,
    text: &'a str,
}

impl Function<'_> {
    /// text 里第 at 个字节在读者文件的第几行。
    fn line_of(&self, at: usize) -> usize {
        self.first_line + self.text[..at].matches('\n').count()
    }
}

/// root 函数，加上它直接或间接用到的那些函数。分支可以写在辅助函数里。
fn functions_behind<'a>(sources: &'a [(PathBuf, String)], root: &str) -> Vec<Function<'a>> {
    let mut all = Vec::new();
    for (file, source) in sources {
        for start in places_of(source, "fn") {
            // 分号先出现的是没有函数体的声明，圆括号紧跟着 fn 的是函数指针类型。
            let body = find_outside(source, start, |rest| rest.starts_with(['{', ';']));
            let Some(body) = body.filter(|body| source[*body..].starts_with('{')) else {
                continue;
            };
            let end = block_end(source, body);
            all.push(Function {
                file,
                first_line: source[..start].matches('\n').count() + 1,
                last_line: source[..end].matches('\n').count() + 1,
                name: words(source[start + 2..].trim_start())
                    .next()
                    .unwrap_or_default(),
                text: &source[start..end],
            });
        }
    }
    let mut reached = HashSet::from([root.to_owned()]);
    loop {
        let before = reached.len();
        for function in &all {
            if reached.contains(function.name) {
                reached.extend(words(function.text).map(str::to_owned));
            }
        }
        // x.into() 实际调用的是 from。
        if reached.contains("into") {
            reached.insert("from".to_owned());
        }
        if reached.len() == before {
            break;
        }
    }
    all.retain(|function| reached.contains(function.name));
    all
}

fn rustc(directory: &Path, args: &[&str]) -> Output {
    prepared(
        Command::new(env::var_os("RUSTC").unwrap_or_else(|| "rustc".into()))
            .current_dir(directory)
            .args(["--edition=2024", "--cap-lints=allow", "--color=never"])
            .args(args)
            .output(),
        "启动 rustc，请检查 Rust 工具链是否可用",
    )
}

fn write_sources(sources: &[(PathBuf, String)]) -> TempDir {
    let temp = TempDir(env::temp_dir().join(format!("mll-8-4-{}", std::process::id())));
    for (path, text) in sources {
        let target = temp.0.join(path);
        let parent = target.parent().unwrap_or(&temp.0);
        prepared(fs::create_dir_all(parent), "创建临时目录");
        prepared(fs::write(&target, text), "写入练习的临时副本");
    }
    temp
}

/// 给枚举多加一个变体再编译，返回编译器在别处的说明，以及 functions 里有没有报漏写。
/// 变体写在原来那一行，后面的行号不变。
fn compile_with_extra(enumeration: &str, extra: &str, functions: &[Function]) -> (String, bool) {
    let mut sources = library_sources();
    let head = format!("enum {enumeration}");
    let changed = sources.iter_mut().any(|(_, source)| {
        let code = code_only(source);
        let Some(start) = places_of(&code, &head).first().copied() else {
            return false;
        };
        let Some(open) = code[start..].find('{') else {
            return false;
        };
        source.insert_str(start + open + 1, &format!(" {extra},"));
        true
    });
    if !changed {
        panic!(
            "在 src 里没找到 {enumeration} 的定义\n期望：保留起始代码里的三种枚举\n实际：没有 {head}"
        );
    }
    let temp = write_sources(&sources);
    let output = rustc(
        &temp.0,
        &[
            "--crate-type=lib",
            "--crate-name=probe",
            "--emit=metadata",
            "--error-format=short",
            "-o",
            "probe.rmeta",
            "lib.rs",
        ],
    );
    let diagnostics = String::from_utf8_lossy(&output.stderr).into_owned();
    let reminded = diagnostics.lines().any(|line| {
        let mut place = line.split(':');
        let file = Path::new(place.next().unwrap_or_default());
        let number: usize = place.next().and_then(|text| text.parse().ok()).unwrap_or(0);
        line.contains("E0004")
            && line.contains(extra)
            && functions.iter().any(|function| {
                function.file == file
                    && (function.first_line..=function.last_line).contains(&number)
            })
    });
    let elsewhere = match diagnostics.trim() {
        "" => String::new(),
        text => format!("。它只提到别处：\n{text}"),
    };
    (elsewhere, reminded)
}

/// 写着事件的那些 match 在哪里。if let 和 matches! 不做穷尽检查，不在此列。
/// 新增事件后编译器一处都没提醒，说明这些 match 各有一个分支兜住了所有别的事件。
fn event_matches(functions: &[Function]) -> Vec<String> {
    let mut found = BTreeMap::new();
    for function in functions {
        for at in places_of(function.text, "match") {
            let open = find_outside(function.text, at, |rest| rest.starts_with('{'));
            if open.is_some_and(|open| names_event(function.text, open)) {
                // 函数套函数时，同一处以里层的函数名为准。
                found.insert((function.file, function.line_of(at)), function.name);
            }
        }
    }
    let place = |((file, line), name): ((&Path, usize), &str)| {
        format!("{name} 里的 match（src/{}:{line}）", file.display())
    };
    found.into_iter().map(place).collect()
}

/// open 是 match 的左花括号。逐个分支看模式里有没有事件，守卫和分支体不看。
fn names_event(text: &str, open: usize) -> bool {
    let mut at = open + 1;
    while let Some(arrow) = find_outside(text, at, |rest| rest.starts_with("=>")) {
        // 模式里不会出现 if，第一个 if 就是守卫的开头。
        let arm = &text[at..arrow];
        let guard = places_of(arm, "if").first().copied();
        let pattern = &arm[..guard.unwrap_or(arm.len())];
        if words(pattern).any(|word| ["Start", "Submit", "Approve", "Reject"].contains(&word)) {
            return true;
        }
        let after = &text[arrow + 2..];
        let body = text.len() - after.trim_start().len();
        at = if text[body..].starts_with('{') {
            (block_end(text, body) + 1).min(text.len())
        } else {
            match find_outside(text, body, |rest| rest.starts_with(',')) {
                Some(comma) => comma + 1,
                None => return false,
            }
        };
    }
    false
}

/// 里面的代码用两次：在判题里直接运行，再作为文本编译一遍，接上改过名称的练习代码。
macro_rules! twice {
    ($($code:tt)*) => {
        mod original { $($code)* }
        const RENAMED: &str = stringify!($($code)*);
    };
}

twice! {
    use lesson_8_4_enums_pattern_matching::{
        DocumentRef, Draft, EventOutcome, TaskEvent, TaskState, transition,
    };

    /// 每种状态遇到每种事件的结果。只看变体，不碰显示名称和调试文本。
    pub fn outcomes() -> String {
        let draft = || Draft {
            source: DocumentRef { library: String::new(), document: String::new(), version: 1 },
            nightly_limit: 1,
        };
        let mut text = String::new();
        for state in 0..5 {
            for event in 0..4 {
                let state = match state {
                    0 => TaskState::Queued,
                    1 => TaskState::Running,
                    2 => TaskState::AwaitingReview(draft()),
                    3 => TaskState::Approved(draft()),
                    _ => TaskState::Rejected { draft: draft(), reason: String::new() },
                };
                let event = match event {
                    0 => TaskEvent::Start,
                    1 => TaskEvent::Submit(draft()),
                    2 => TaskEvent::Approve,
                    _ => TaskEvent::Reject(String::new()),
                };
                let run = std::panic::AssertUnwindSafe(|| transition(state, event));
                text.push_str(match std::panic::catch_unwind(run) {
                    Err(_) => "panic",
                    Ok((TaskState::Queued, _)) => "queued",
                    Ok((TaskState::Running, _)) => "running",
                    Ok((TaskState::AwaitingReview(_), EventOutcome::Applied)) => "awaiting",
                    Ok((TaskState::AwaitingReview(_), _)) => "awaiting-kept",
                    Ok((TaskState::Approved(_), EventOutcome::Applied)) => "approved",
                    Ok((TaskState::Approved(_), _)) => "approved-kept",
                    Ok((TaskState::Rejected { .. }, EventOutcome::Applied)) => "rejected",
                    Ok((TaskState::Rejected { .. }, _)) => "rejected-kept",
                });
                text.push(' ');
            }
        }
        text
    }
}

/// 把 label 和两种枚举的调试文本换掉，再走一遍所有迁移。换完编译不了就返回 None，不算错。
fn outcomes_after_rename() -> Option<String> {
    const NAME: &str = "lesson_8_4_enums_pattern_matching";
    let mut sources = library_sources();
    for (_, source) in &mut sources {
        for at in places_of(&code_only(source), "label").into_iter().rev() {
            if source[..at].trim_end().ends_with("fn") {
                source.insert_str(at, "mll_");
            }
        }
        if !places_of(&code_only(source), "enum TaskState").is_empty() {
            source.push_str(
                "\nimpl TaskState { pub fn label(&self) -> &'static str { \"改过的名称\" } }\n",
            );
        }
        for enumeration in ["TaskState", "TaskEvent"] {
            let code = code_only(source);
            let Some(end) = places_of(&code, &format!("enum {enumeration}")).pop() else {
                continue;
            };
            let Some(start) = code[..end].rfind("#[derive(") else {
                continue;
            };
            let derives = &source[start..end];
            let kept = derives.replace("Debug, ", "").replace("Debug", "");
            if kept != derives {
                source.replace_range(start..end, &kept);
                source.push_str(&format!(
                    "\nimpl std::fmt::Debug for {enumeration} {{\n    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {{ f.write_str(\"改过的名称\") }}\n}}\n"
                ));
            }
        }
    }
    sources.push((
        PathBuf::from("mll_probe.rs"),
        format!("{RENAMED}\nfn main() {{ print!(\"\\n{{}}\", outcomes()); }}\n"),
    ));
    let temp = write_sources(&sources);
    let library = rustc(
        &temp.0,
        &["--crate-type=rlib", "--crate-name", NAME, "lib.rs"],
    );
    if !library.status.success() {
        return None;
    }
    let program = rustc(
        &temp.0,
        &[
            "-L",
            ".",
            "--extern",
            NAME,
            "-o",
            "mll_probe.exe",
            "mll_probe.rs",
        ],
    );
    if !program.status.success() {
        panic!(
            "判题准备失败：编译改过名称的练习副本\n期望：准备成功\n实际：{}",
            String::from_utf8_lossy(&program.stderr)
        );
    }
    let run = prepared(
        Command::new(temp.0.join("mll_probe.exe")).output(),
        "运行改过名称的练习副本",
    );
    // 练习代码自己也可能打印东西，只取最后一行。
    let stdout = String::from_utf8_lossy(&run.stdout);
    Some(stdout.lines().last().unwrap_or_default().to_owned())
}

#[test]
fn stays_correct_when_enums_change() {
    let sources: Vec<_> = library_sources()
        .into_iter()
        .map(|(path, source)| (path, code_only(&source)))
        .collect();
    let (naming, rules) = (
        functions_behind(&sources, "label"),
        functions_behind(&sources, "transition"),
    );
    let silent = "编译器没有提醒这里，新变体会悄悄走进兜底分支";

    let (elsewhere, reminded) = compile_with_extra("TaskState", "MllCancelled", &naming);
    if !reminded {
        panic!(
            "给 TaskState 临时加一个状态 MllCancelled 后，label 没有报漏写\n期望：编译器在 label 里报 E0004，指出新状态还没有名称，所以 label 要逐个列出状态，不用 _ 兜底\n实际：{silent}{elsewhere}"
        );
    }

    let (elsewhere, reminded) = compile_with_extra("TaskEvent", "MllPaused", &rules);
    let written = event_matches(&rules);
    if !reminded && !written.is_empty() {
        panic!(
            "给 TaskEvent 临时加一个事件 MllPaused 后，{}没有报漏写\n期望：编译器在这里报 E0004，所以兜底分支的事件要逐个列出，不用 _ 或小写名字代替\n实际：{silent}{elsewhere}",
            written.join("、")
        );
    }

    watch_crashes();
    if outcomes_after_rename().is_some_and(|renamed| renamed != original::outcomes()) {
        panic!(
            "只改状态的显示名称和 {{:?}} 的文本，迁移结果就变了\n期望：transition 按枚举的变体判断状态和事件，改名称不影响规则\n实际：改名后有的迁移得到了别的结果，可能是在比较 label() 或 format!(\"{{:?}}\") 得到的文本"
        );
    }
}

#[test]
fn starts_only_from_queue() {
    check(Queued, Start, Running, Applied);
    refuse(Running, Start);
    refuse(AwaitingReview(sample()), Start);
}

#[test]
fn submits_only_while_running() {
    submit(Running, draft("travel", "expense-policy", 1, 500));
    submit(Running, draft("travel", "expense-policy", 2, 650));
    submit(Running, draft("office", "lodging", 7, 1812));
    refuse(Queued, Submit(sample()));
    refuse(
        AwaitingReview(sample()),
        Submit(draft("travel", "expense-policy", 1, 500)),
    );
}

#[test]
fn approves_only_awaiting_review() {
    for draft in [
        sample(),
        draft("travel", "expense-policy", 1, 500),
        draft("finance", "lodging", 7, 1812),
    ] {
        check(
            AwaitingReview(draft.clone()),
            Approve,
            Approved(draft),
            Applied,
        );
    }
    refuse(Queued, Approve);
    refuse(Running, Approve);
}

#[test]
fn rejects_only_awaiting_review() {
    for (draft, text) in [
        (sample(), reason()),
        (
            draft("finance", "lodging", 7, 812),
            String::from("  核对段落 2 🧳\n"),
        ),
    ] {
        check(
            AwaitingReview(draft.clone()),
            Reject(text.clone()),
            Rejected {
                draft,
                reason: text,
            },
            Applied,
        );
    }
    refuse(Queued, Reject(reason()));
    refuse(Running, Reject(reason()));
}

#[test]
fn keeps_terminal_states() {
    let approved = Approved(draft("finance", "expense-policy", 1, 913));
    let rejected = Rejected {
        draft: sample(),
        reason: reason(),
    };
    for state in [approved, rejected] {
        for event in [
            Start,
            Submit(draft("travel", "expense-policy", 1, 500)),
            Approve,
            Reject(String::from("第二次审核")),
        ] {
            refuse(state.clone(), event);
        }
    }
}

#[test]
fn keeps_documents_distinct() {
    // finance 的金额在这里是判题输入，用来检测丢字段和写死输出。
    let finance = draft("finance", "expense-policy", 1, 913);
    let travel_old = draft("travel", "expense-policy", 1, 500);
    let travel_new = draft("travel", "expense-policy", 2, 650);
    let first = submit(check(Queued, Start, Running, Applied), travel_old.clone());
    let second = submit(check(Queued, Start, Running, Applied), finance.clone());
    let third = submit(check(Queued, Start, Running, Applied), travel_new.clone());

    check(second, Approve, Approved(finance), Applied);
    let first = refuse(first, Submit(travel_new.clone()));
    check(third, Approve, Approved(travel_new), Applied);
    check(
        first,
        Reject(reason()),
        Rejected {
            draft: travel_old,
            reason: reason(),
        },
        Applied,
    );
}

/// 文本内容在堆上的位置。移动 String 时它不变，复制出来的那一份在别处。
fn places(draft: &Draft) -> [(&'static str, *const u8); 2] {
    [
        ("草稿里的库名", draft.source.library.as_ptr()),
        ("草稿里的文档名", draft.source.document.as_ptr()),
    ]
}

fn moved(step: &str, before: &[(&'static str, *const u8)], after: &[(&'static str, *const u8)]) {
    for ((name, from), (_, to)) in before.iter().zip(after) {
        if from != to {
            panic!(
                "{step}，{name}被复制了一份\n期望：把原来的值移进返回的状态，文本留在原来的内存里\n实际：文本出现在另一块内存，检查有没有用 clone 或重新拼出草稿"
            );
        }
    }
}

fn step_to(step: &str, previous: TaskState, event: TaskEvent) -> TaskState {
    let input = format!("{previous:?} + {event:?}");
    run_exercise(|| transition(previous, event).0).unwrap_or_else(|crash| {
        panic!("{step}时程序中断，输入是 {input}\n期望：返回新状态\n实际：{crash}")
    })
}

#[test]
fn moves_instead_of_copying() {
    let wrong = |step: &str, expected: &str, state: &TaskState| -> ! {
        panic!("{step}没有得到{expected}\n期望：{expected}，带着原来的草稿\n实际：{state:?}")
    };

    let submitted = draft("travel", "expense-policy", 2, 650);
    let before = places(&submitted);
    let state = step_to("提交草稿", Running, Submit(submitted));
    let AwaitingReview(current) = &state else {
        wrong("提交草稿后", "待审核", &state)
    };
    moved("提交草稿后", &before, &places(current));

    let state = step_to("在待审核状态下重复开始", state, Start);
    let AwaitingReview(current) = &state else {
        wrong("在待审核状态下重复开始，", "待审核", &state)
    };
    moved("事件被拒绝后", &before, &places(current));

    let state = step_to("批准草稿", state, Approve);
    let Approved(current) = &state else {
        wrong("批准后", "已批准", &state)
    };
    moved("批准后", &before, &places(current));

    let rejected = draft("finance", "lodging", 7, 1812);
    let text = reason();
    let (before, reason_before) = (places(&rejected), [("驳回原因", text.as_ptr())]);
    let state = step_to("驳回草稿", AwaitingReview(rejected), Reject(text));
    let Rejected { draft, reason } = &state else {
        wrong("驳回后", "已驳回", &state)
    };
    moved("驳回后", &before, &places(draft));
    moved("驳回后", &reason_before, &[("驳回原因", reason.as_ptr())]);
}
