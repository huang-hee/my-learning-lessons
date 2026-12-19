use policy_macros::{Policy, policy_rows};
use std::any::{Any, type_name_of_val};
use std::marker::PhantomData;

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
fn different_library_or_document() {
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
}

#[test]
fn different_version_or_limit() {
    let original = Policy::new("travel", "v1", 500);
    let updated = Policy::new("travel", "v2", 500);
    let revised_limit = Policy::new("travel", "v1", 650);
    expect_equal(
        "检查规则相等性是否比较了版本，即使两个版本限额相同。",
        false,
        original == updated,
    );
    expect_equal(
        "检查规则相等性是否比较了每晚限额，即使两条规则的身份相同。",
        false,
        original == revised_limit,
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
