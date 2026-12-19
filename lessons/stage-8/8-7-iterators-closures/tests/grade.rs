use policy_log_stats::{Stats, Warning, matching_amounts, parse_warning, scope_matcher, summarize};
use std::cell::Cell;
use std::fmt::Debug;
use std::panic::{AssertUnwindSafe, catch_unwind};

const SCOPE: &str = "travel/expense-policy@2";

fn run<T>(context: &str, action: impl FnOnce() -> T) -> T {
    catch_unwind(AssertUnwindSafe(action)).unwrap_or_else(|_| {
        panic!("{context}\n期望：正常返回结果\n实际：运行中发生 panic");
    })
}

fn check<T: Debug + PartialEq>(context: &str, expected: T, actual: T) {
    if actual != expected {
        panic!("{context}\n期望：{expected:?}\n实际：{actual:?}");
    }
}

#[test]
fn parses_warning_fields() {
    for (line, scope, amount) in [
        (
            "WARN travel/expense-policy@1 550",
            "travel/expense-policy@1",
            550,
        ),
        (
            "  WARN\tfinance/expense-policy@2  900 ",
            "finance/expense-policy@2",
            900,
        ),
        ("WARN travel/expense-policy@2 0", SCOPE, 0),
        ("WARN travel/expense-policy@2 +680", SCOPE, 680),
    ] {
        let context = format!("解析有效告警 {line:?}");
        check(
            &context,
            Some(Warning { scope, amount }),
            run(&context, || parse_warning(line)),
        );
    }
}

#[test]
fn skips_invalid_lines() {
    for line in [
        "",
        "INFO travel/expense-policy@2 600",
        "WARNING travel/expense-policy@2 680",
        "WARN\u{00a0}travel/expense-policy@2 680",
        "WARN travel/expense-policy@2",
        "WARN travel/expense-policy@2 680 trailing",
        "WARN travel/expense-policy@2 unknown",
        "WARN travel/expense-policy@2 -1",
        "WARN travel/expense-policy@2 4294967296",
    ] {
        let context = format!("跳过无效日志 {line:?}");
        check(&context, None, run(&context, || parse_warning(line)));
    }
}

#[test]
fn keeps_matchers_independent() {
    let context = "两个匹配器应各自保留传入的制度身份";
    let travel = run(context, || scope_matcher(SCOPE.to_owned()));
    let finance = run(context, || {
        scope_matcher("finance/expense-policy@2".to_owned())
    });
    for (candidate, expected) in [
        (SCOPE, (true, false)),
        ("finance/expense-policy@2", (false, true)),
        ("travel/expense-policy@1", (false, false)),
        ("travel/expense-policy@20", (false, false)),
        (SCOPE, (true, false)),
    ] {
        let context = format!("比较两个匹配器对 {candidate:?} 的判断");
        check(
            &context,
            expected,
            run(&context, || (travel(candidate), finance(candidate))),
        );
    }
}

#[test]
fn streams_only_matching_amounts() {
    let context = "读取混合日志中的有效金额，保持同一制度的原始顺序和重复记录";
    let source = [
        "WARN finance/expense-policy@2 970",
        "WARN travel/expense-policy@2 720",
        "WARN travel/expense-policy@1 750",
        "WARN travel/expense-policy@2 unknown",
        "WARN travel/expense-policy@2 0",
        "WARN travel/expense-policy@20 800",
        "WARN travel/expense-policy@2 675",
        "WARN travel/expense-policy@2 720",
    ];
    for (scope, expected) in [
        (SCOPE, vec![720, 0, 675, 720]),
        ("finance/expense-policy@2", vec![970]),
        ("travel/expense-policy@3", vec![]),
    ] {
        let values = run(context, || {
            matching_amounts(source.into_iter(), scope.to_owned()).collect::<Vec<_>>()
        });
        check(context, expected, values);
    }
}

#[test]
fn reads_only_when_requested() {
    let read = Cell::new(0);
    let source = [
        "INFO travel/expense-policy@2 600",
        "WARN travel/expense-policy@2 680",
        "WARN finance/expense-policy@2 900",
        "WARN travel/expense-policy@2 720",
        "WARN travel/expense-policy@2 810",
    ]
    .into_iter()
    .inspect(|_| read.set(read.get() + 1));
    let context = "创建金额管道时读取的日志行数";
    let mut amounts = run(context, || matching_amounts(source, SCOPE.to_owned()));
    check(context, 0, read.get());

    let context = "第一次取金额后，检查金额和已读行数";
    let first = run(context, || amounts.next());
    check(context, (Some(680), 2), (first, read.get()));

    let context = "第二次取金额后，检查金额和已读行数";
    let second = run(context, || amounts.next());
    check(context, (Some(720), 4), (second, read.get()));
}

#[test]
fn counts_and_sums_amounts() {
    for (amounts, limit, expected) in [
        (
            vec![720, 680],
            8,
            Stats {
                count: 2,
                total: 1400,
            },
        ),
        (
            vec![u32::MAX, 1, 0],
            3,
            Stats {
                count: 3,
                total: 4_294_967_296,
            },
        ),
        (vec![], 8, Stats { count: 0, total: 0 }),
    ] {
        let context = format!("统计金额 {amounts:?}，上限 {limit}");
        check(
            &context,
            expected,
            run(&context, || summarize(amounts.into_iter(), limit)),
        );
    }
}

#[test]
fn stops_at_limit() {
    let rows = [
        "WARN finance/expense-policy@2 900",
        "WARN travel/expense-policy@2 680",
        "WARN travel/expense-policy@2 unknown",
        "WARN travel/expense-policy@2 720",
        "WARN travel/expense-policy@2 810",
    ];
    for (limit, expected_stats, expected_reads) in [
        (0, Stats { count: 0, total: 0 }, 0),
        (
            1,
            Stats {
                count: 1,
                total: 680,
            },
            2,
        ),
        (
            2,
            Stats {
                count: 2,
                total: 1400,
            },
            4,
        ),
    ] {
        let read = Cell::new(0);
        let source = rows.into_iter().inspect(|_| read.set(read.get() + 1));
        let context = format!("统计前 {limit} 条匹配，检查统计和已读行数");
        let stats = run(&context, || {
            summarize(matching_amounts(source, SCOPE.to_owned()), limit)
        });
        check(
            &context,
            (expected_stats, expected_reads),
            (stats, read.get()),
        );
    }
}
