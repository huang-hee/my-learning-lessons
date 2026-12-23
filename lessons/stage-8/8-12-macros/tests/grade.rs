use policy_macros::{Policy, policy_rows};
use std::any::{Any, type_name_of_val};
use std::env::consts::{DLL_PREFIX, DLL_SUFFIX, EXE_SUFFIX};
use std::ffi::OsString;
use std::fs;
use std::marker::PhantomData;
use std::path::{Path, PathBuf};
use std::process::{Command, Output};

fn row(policy: &Policy) -> (&str, &str, &str, u32) {
    (
        policy.library,
        policy.document,
        policy.version,
        policy.nightly_limit,
    )
}

fn expect_equal<T: std::fmt::Debug + PartialEq>(message: &str, expected: T, actual: T) {
    if actual != expected {
        panic!("{message}\n期望：{expected:?}\n实际：{actual:?}");
    }
}

#[test]
fn empty_rows() {
    let rows = policy_rows!();
    let Some(typed_rows) = (&rows as &dyn Any).downcast_ref::<Vec<Policy>>() else {
        panic!(
            "检查空清单分支返回的元素类型。\n期望：Vec<Policy>\n实际：{}",
            type_name_of_val(&rows)
        );
    };
    expect_equal("检查空清单对应的宏规则。", 0, typed_rows.len());
}

mod consumer {
    use policy_macros::policy_rows;

    pub fn one() -> Vec<policy_macros::Policy> {
        policy_rows![("travel", "v2") => 650]
    }
}

#[test]
fn one_row() {
    let rows = consumer::one();
    let actual: Vec<_> = rows.iter().map(row).collect();
    expect_equal(
        "检查单条输入展开后的构造参数和库路径。",
        vec![("travel", "expense-policy", "v2", 650)],
        actual,
    );
}

/// 用一条 `count` 行的清单单独编译一段程序。练习的规则匹配不上时，说明里能带上编译器的原文。
fn check_long_list(file: &str, count: u32, trailing: &str) {
    let rows: Vec<_> = (1..=count)
        .map(|index| format!("(\"travel\", \"v{index}\") => {}", 400 + index * 10))
        .collect();
    let list = rows.join(",\n        ");
    let source = format!(
        "use policy_macros::policy_rows;\n\nfn main() {{\n    let rows = policy_rows![\n        {list}{trailing}\n    ];\n    for row in &rows {{\n        println!(\"{{}} {{}} {{}}\", row.library, row.version, row.nightly_limit);\n    }}\n}}\n"
    );
    let ending = if trailing.is_empty() { "不带" } else { "带" };
    let what = format!("{count} 条的清单，末尾{ending}逗号。");
    let compiled = compile_with("policy_macros", compiled_library(), file, &source);
    if !compiled.status.success() {
        panic!(
            "{what}\n期望：用重复匹配任意多条，生成 {count} 条制度\n实际：编译失败\n{}",
            first_error(&compiled)
        );
    }
    let expected: Vec<_> = (1..=count)
        .map(|index| format!("travel v{index} {}", 400 + index * 10))
        .collect();
    let output = output_of(file);
    let actual: Vec<_> = output.lines().map(str::to_owned).collect();
    expect_equal(&what, expected, actual);
}

#[test]
fn trailing_comma() {
    let rows = policy_rows![("finance", "v3") => 710,];
    let actual: Vec<_> = rows.iter().map(row).collect();
    expect_equal(
        "检查单条清单带尾逗号时是否生成一条完整的制度。",
        vec![("finance", "expense-policy", "v3", 710)],
        actual,
    );
    let rows = policy_rows![
        ("travel", "v1") => 500,
        ("travel", "v2") => 650,
        ("finance", "v1") => 500,
    ];
    let actual: Vec<_> = rows.iter().map(row).collect();
    expect_equal(
        "检查多条清单带尾逗号时是否保留每条制度及原有顺序。",
        vec![
            ("travel", "expense-policy", "v1", 500),
            ("travel", "expense-policy", "v2", 650),
            ("finance", "expense-policy", "v1", 500),
        ],
        actual,
    );
    check_long_list("rows-trailing.rs", 6, ",");
}

#[test]
fn multiple_rows() {
    let rows = policy_rows![
        ("travel", "v2") => 650,
        ("finance", "v1") => 500,
        ("travel", "v1") => 500
    ];
    let actual: Vec<_> = rows.iter().map(row).collect();
    expect_equal(
        "检查重复匹配和生成的顺序，并保留不同库的同名规则。",
        vec![
            ("travel", "expense-policy", "v2", 650),
            ("finance", "expense-policy", "v1", 500),
            ("travel", "expense-policy", "v1", 500),
        ],
        actual,
    );
    check_long_list("rows-many.rs", 11, "");
}

#[test]
fn evaluate_once() {
    // 起始代码与第 1 步的兜底规则尚未执行这些表达式。
    #[allow(unused_mut)]
    let mut calls = Vec::new();
    let _rows = policy_rows![
        ({ calls.push("库 1"); "travel" }, { calls.push("版本 1"); "v1" })
            => { calls.push("限额 1"); 500 },
        ({ calls.push("库 2"); "finance" }, { calls.push("版本 2"); "v2" })
            => { calls.push("限额 2"); 600 },
    ];
    expect_equal(
        "检查展开代码是否重复执行、跳过或调换了调用者的表达式。",
        vec!["库 1", "版本 1", "限额 1", "库 2", "版本 2", "限额 2"],
        calls,
    );
}

#[test]
fn equality_uses_every_field() {
    struct EqProbe<T>(PhantomData<T>);

    trait CheckEq {
        fn supports_eq(self) -> bool;
    }

    impl<T> CheckEq for &EqProbe<T> {
        fn supports_eq(self) -> bool {
            false
        }
    }

    impl<T: Eq> CheckEq for &&EqProbe<T> {
        fn supports_eq(self) -> bool {
            true
        }
    }

    // T 不满足 Eq 时，方法查找解引用一次，选用无约束的实现。
    if !(&&EqProbe::<Policy>(PhantomData)).supports_eq() {
        panic!(
            "检查第 3 步是否为 Policy 实现了 Eq。\n期望：Policy 实现 Eq\n实际：Policy 没有实现 Eq"
        );
    }

    let travel = Policy::new("travel", "v1", 500);
    let copied = Policy::new("travel", "v1", 500);
    let finance = Policy::new("finance", "v1", 500);
    let mut other_document = Policy::new("travel", "v1", 500);
    other_document.document = "lodging-policy";
    expect_equal(
        "检查规则相等性是否比较了库，且保留了相同值可相等的行为。",
        (true, false),
        (travel == copied, travel == finance),
    );
    expect_equal(
        "检查规则相等性是否比较了文档，即使库、版本和限额相同。",
        false,
        travel == other_document,
    );
    let newer = Policy::new("travel", "v2", 500);
    let revised_limit = Policy::new("travel", "v1", 650);
    expect_equal(
        "检查规则相等性是否比较了版本，即使两个版本限额相同。",
        false,
        travel == newer,
    );
    expect_equal(
        "检查规则相等性是否比较了每晚限额，即使两条规则的身份相同。",
        false,
        travel == revised_limit,
    );
}

#[test]
fn debug_fields() {
    let actual = format!("{:?}", Policy::new("finance", "v3", 710));
    let missing: Vec<_> = ["finance", "expense-policy", "v3", "710"]
        .into_iter()
        .filter(|value| !actual.contains(*value))
        .collect();
    if !missing.is_empty() {
        panic!(
            "检查 Policy 的 Debug 是否显示了所有字段。\n期望：包含 finance、expense-policy、v3、710\n实际：{actual}"
        );
    }
}

fn setup<T>(result: std::io::Result<T>, purpose: &str) -> T {
    result.unwrap_or_else(|error| panic!("判题准备失败：{purpose}\n期望：准备成功\n实际：{error}"))
}

/// 判题程序所在的目录，练习的库和过程宏也编译在这里。
fn build_folder() -> PathBuf {
    let exe = setup(std::env::current_exe(), "找到判题程序所在目录");
    exe.parent().unwrap_or(Path::new(".")).to_owned()
}

/// 本次判题刚编译出来的那一份，文件名在前缀和后缀之间带一段哈希。
fn newest_build(prefix: &str, suffix: &str) -> Option<PathBuf> {
    setup(fs::read_dir(build_folder()), "读取编译目录")
        .flatten()
        .filter(|entry| {
            let name = entry.file_name().to_string_lossy().into_owned();
            name.starts_with(prefix) && name.ends_with(suffix)
        })
        .max_by_key(|entry| entry.metadata().and_then(|meta| meta.modified()).ok())
        .map(|entry| entry.path())
}

fn compiled_macro() -> PathBuf {
    newest_build(&format!("{DLL_PREFIX}field_names-"), DLL_SUFFIX).unwrap_or_else(|| {
        panic!("没有找到编译好的 field-names 包\n期望：Cargo.toml 依赖它，并写着 proc-macro = true\n实际：编译目录里没有这个过程宏")
    })
}

fn compiled_library() -> PathBuf {
    newest_build("libpolicy_macros-", ".rlib").unwrap_or_else(|| {
        panic!("没有找到编译好的 policy-macros 包\n期望：src/lib.rs 编译成功\n实际：编译目录里没有这个库")
    })
}

fn program_of(file: &str) -> String {
    format!("{}{EXE_SUFFIX}", file.trim_end_matches(".rs"))
}

/// 用 rustc 单独编译一小段程序，它能使用练习里的 `name` 包。
fn compile_with(name: &str, build: PathBuf, file: &str, source: &str) -> Output {
    setup(fs::write(file, source), "写入试用宏的程序");
    let mut library = OsString::from(format!("{name}="));
    library.push(build);
    let mut dependencies = OsString::from("dependency=");
    dependencies.push(build_folder());
    setup(
        Command::new("rustc")
            .args(["--edition=2024", "--color=never", "-Awarnings", "--extern"])
            .arg(library)
            .arg("-L")
            .arg(dependencies)
            .arg(file)
            .arg("-o")
            .arg(program_of(file))
            .output(),
        "启动 rustc，请检查 Rust 工具链是否可用",
    )
}

fn compile_with_macro(file: &str, source: &str) -> Output {
    compile_with("field_names", compiled_macro(), file, source)
}

/// 后面几处错误多半由第一处引起，只留第一处。
fn first_error(output: &Output) -> String {
    let diagnostics = String::from_utf8_lossy(&output.stderr);
    let first = diagnostics.split("\n\n").next().unwrap_or("");
    first.trim().to_owned()
}

fn output_of(file: &str) -> String {
    let program = setup(fs::canonicalize(program_of(file)), "找到试用程序");
    let output = setup(Command::new(program).output(), "运行试用程序");
    String::from_utf8_lossy(&output.stdout).into_owned()
}

fn check_field_names(file: &str, what: &str, declarations: &str, call: &str, expected: &str) {
    let source = format!(
        "use field_names::FieldNames;\n\n{declarations}\n\nfn main() {{\n    print!(\"{{}}\", {call}::field_names().join(\",\"));\n}}\n"
    );
    let compiled = compile_with_macro(file, &source);
    if !compiled.status.success() {
        panic!(
            "{what}\n{declarations}\n期望：能编译，{call}::field_names() 返回字段名清单\n实际：\n{}",
            first_error(&compiled)
        );
    }
    let actual = output_of(file);
    if actual != expected {
        panic!("{what}\n{declarations}\n期望：{expected}\n实际：{actual}");
    }
}

/// `Policy` 还没有 `field_names()` 时用这一份。类型自己的关联函数优先于 trait 里的。
trait NoFieldNames {
    fn field_names() -> &'static [&'static str] {
        &[]
    }
}

impl NoFieldNames for Policy {}

#[test]
fn field_names_are_generated() {
    check_field_names(
        "names-plain.rs",
        "给普通的结构体派生 FieldNames。",
        "#[derive(FieldNames)]\nstruct Claim {\n    traveler: String,\n    city: String,\n    nights: u32,\n}",
        "Claim",
        "traveler,city,nights",
    );
    check_field_names(
        "names-generic.rs",
        "结构体带着生命周期、泛型和约束，派生出来的 impl 也要带上。",
        "#[derive(FieldNames)]\nstruct Page<'a, T: Clone>\nwhere\n    T: PartialEq,\n{\n    items: &'a [T],\n    cursor: Option<u32>,\n}",
        "Page::<u8>",
        "items,cursor",
    );
    // 名字里带进程号，每次判题都不一样，只能从输入里读出来。
    let tag = std::process::id();
    check_field_names(
        "names-attributes.rs",
        "字段带着 pub、文档注释和属性，还有一个字段叫 r#type，它的名字是 type。",
        &format!(
            "/// 一条审批记录\n#[derive(Debug, FieldNames)]\npub struct Record{tag} {{\n    /// 单据类型\n    pub r#type: String,\n    #[allow(dead_code)]\n    pub(crate) amount_{tag}: u32,\n    approved: bool,\n    pub note: Option<String>,\n}}"
        ),
        &format!("Record{tag}"),
        &format!("type,amount_{tag},approved,note"),
    );
    expect_equal(
        "派生宏本身没有问题，但 Policy 的字段名和课文的不一样。由派生列表里的 FieldNames 生成，不用手写 field_names()，也不要增减 Policy 的字段。",
        "library,document,version,nightly_limit".to_owned(),
        Policy::field_names().join(","),
    );
}

fn check_rejected(file: &str, kind: &str, declaration: &str) {
    let source = format!(
        "use field_names::FieldNames;\n\n#[derive(FieldNames)]\n{declaration}\n\nfn main() {{}}\n"
    );
    let expected = "期望：编译失败，错误指着这个类型，说明 FieldNames 只支持有具名字段的结构体";
    let compiled = compile_with_macro(file, &source);
    if compiled.status.success() {
        panic!(
            "{kind}上写 #[derive(FieldNames)]，什么提示也没有。\n{declaration}\n{expected}\n实际：编译通过"
        );
    }
    let diagnostics = String::from_utf8_lossy(&compiled.stderr);
    let first = first_error(&compiled);
    let title = first.lines().next().unwrap_or("");
    let explains = ["结构体", "struct"].iter().any(|word| title.contains(word));
    if !explains || diagnostics.contains("panicked") {
        panic!(
            "{kind}上写 #[derive(FieldNames)]，错误没有说清原因。\n{declaration}\n{expected}\n实际：\n{first}"
        );
    }
    // 派生属性在第 3 行，类型从第 4 行开始
    let line = first
        .lines()
        .find_map(|line| line.trim_start().strip_prefix("--> "))
        .and_then(|place| place.rsplit(':').nth(1)?.parse::<usize>().ok());
    if line.is_none_or(|line| line < 4) {
        panic!(
            "{kind}上写 #[derive(FieldNames)]，错误指在派生属性上，看不出是哪个类型的问题。\n{declaration}\n{expected}\n实际：\n{first}"
        );
    }
}

#[test]
fn unsupported_types_are_explained() {
    check_rejected(
        "reject-enum.rs",
        "枚举",
        "enum Decision {\n    Approved,\n    Rejected { reason: String },\n}",
    );
    check_rejected(
        "reject-union.rs",
        "联合体",
        "union Amount {\n    yuan: u32,\n    bytes: [u8; 4],\n}",
    );
    check_rejected("reject-tuple.rs", "元组结构体", "struct NightlyLimit(u32);");
}
