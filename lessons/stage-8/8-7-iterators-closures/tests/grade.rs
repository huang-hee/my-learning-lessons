use policy_log_stats::{Stats, Warning, matching_amounts, parse_warning, scope_matcher, summarize};
use std::alloc::{GlobalAlloc, Layout, System};
use std::cell::Cell;
use std::fmt::Debug;
use std::panic::{AssertUnwindSafe, catch_unwind, set_hook, take_hook};
use std::path::Path;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Mutex, MutexGuard, Once, PoisonError};

const TRAVEL: &str = "travel/expense-policy@2";
const FINANCE: &str = "finance/expense-policy@2";

/// 达到这个字节数的内存申请才计数，日常打印和小集合不算。
const LARGE: usize = 60_000;
static LARGE_ALLOCS: AtomicUsize = AtomicUsize::new(0);
static LARGE_FREES: AtomicUsize = AtomicUsize::new(0);

struct Counting;

unsafe impl GlobalAlloc for Counting {
    unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
        if layout.size() >= LARGE {
            LARGE_ALLOCS.fetch_add(1, Ordering::Relaxed);
        }
        unsafe { System.alloc(layout) }
    }

    unsafe fn dealloc(&self, pointer: *mut u8, layout: Layout) {
        if layout.size() >= LARGE {
            LARGE_FREES.fetch_add(1, Ordering::Relaxed);
        }
        unsafe { System.dealloc(pointer, layout) }
    }
}

#[global_allocator]
static ALLOCATOR: Counting = Counting;

/// 执行期间申请、释放了几次大块内存。
fn large_memory<T>(action: impl FnOnce() -> T) -> (T, usize, usize) {
    let count = || {
        (
            LARGE_ALLOCS.load(Ordering::Relaxed),
            LARGE_FREES.load(Ordering::Relaxed),
        )
    };
    let before = count();
    let value = action();
    let after = count();
    (value, after.0 - before.0, after.1 - before.1)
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

/// 调用学习者的代码。它 panic 时，把位置和原文写进「实际」。
fn run<T>(context: &str, action: impl FnOnce() -> T) -> T {
    watch_crashes();
    catch_unwind(AssertUnwindSafe(action)).unwrap_or_else(|panic| {
        // 下面的日志来源发现问题时，说明已经写好，原样交出去。
        if let Some(text) = panic.downcast_ref::<&str>()
            && text.contains("\n期望：")
        {
            panic!("{text}");
        }
        let place = crashes()
            .first()
            .cloned()
            .unwrap_or_else(|| "位置不在 src 里，加 --verbose 看完整的调用栈".to_owned());
        panic!("{context}，程序中断了\n期望：正常返回结果\n实际：运行中发生 panic\n{place}");
    })
}

fn check<T: Debug + PartialEq>(context: &str, expected: T, actual: T) {
    if actual != expected {
        panic!("{context}\n期望：{expected:?}\n实际：{actual:?}");
    }
}

/// 日志来源。记下被读了几行；读完以后还反复来要就报错，免得判题一直等下去。
struct Source<'a> {
    rows: std::slice::Iter<'a, &'a str>,
    read: &'a Cell<usize>,
    after_end: usize,
}

impl<'a> Source<'a> {
    fn new(rows: &'a [&'a str], read: &'a Cell<usize>) -> Self {
        read.set(0);
        Self {
            rows: rows.iter(),
            read,
            after_end: 0,
        }
    }
}

impl<'a> Iterator for Source<'a> {
    type Item = &'a str;

    fn next(&mut self) -> Option<&'a str> {
        let Some(row) = self.rows.next() else {
            self.after_end += 1;
            if self.after_end > 1000 {
                panic!(
                    "日志已经读完，还在不停地取下一行\n期望：上游返回 None 后，自己也返回 None\n实际：又取了 1000 次，再下去就是死循环"
                );
            }
            return None;
        };
        self.read.set(self.read.get() + 1);
        Some(row)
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
        ("  WARN\tfinance/expense-policy@2  900 ", FINANCE, 900),
        ("WARN travel/expense-policy@2 0", TRAVEL, 0),
        ("WARN travel/expense-policy@2 +680", TRAVEL, 680),
        (
            "WARN office/会议室@11 4294967295",
            "office/会议室@11",
            u32::MAX,
        ),
    ] {
        let context = format!("解析有效告警 {line:?}");
        let warning = run(&context, || parse_warning(line));
        if let Some(warning) = &warning
            && warning.scope == scope
            && !line
                .as_bytes()
                .as_ptr_range()
                .contains(&warning.scope.as_ptr())
        {
            panic!(
                "{context}，制度身份被复制了一份\n期望：scope 直接借用传入的 line\n实际：文本出现在另一块内存"
            );
        }
        check(&context, Some(Warning { scope, amount }), warning);
    }
}

#[test]
fn skips_invalid_lines() {
    for line in [
        "",
        "WARN",
        "INFO travel/expense-policy@2 600",
        "WARNING travel/expense-policy@2 680",
        "warn travel/expense-policy@2 680",
        "INFO WARN 680",
        "WARN\u{00a0}travel/expense-policy@2 680",
        "WARN travel/expense-policy@2",
        "WARN travel/expense-policy@2 680 trailing",
        "WARN travel/expense-policy@2 unknown",
        "WARN travel/expense-policy@2 680.5",
        "WARN travel/expense-policy@2 680元",
        "WARN travel/expense-policy@2 -1",
        "WARN travel/expense-policy@2 4294967296",
    ] {
        let context = format!("跳过无效日志 {line:?}");
        check(&context, None, run(&context, || parse_warning(line)));
    }
}

#[test]
fn keeps_matchers_independent() {
    let office_scope = "office/lodging@7";
    let context = "创建两个匹配器";
    let travel = run(context, || scope_matcher(TRAVEL.to_owned()));
    let office = run(context, || scope_matcher(office_scope.to_owned()));
    for (candidate, expected) in [
        (TRAVEL, (true, false)),
        (office_scope, (false, true)),
        (FINANCE, (false, false)),
        ("travel/expense-policy@1", (false, false)),
        ("travel/expense-policy@20", (false, false)),
        ("Travel/expense-policy@2", (false, false)),
        ("old/travel/expense-policy@2", (false, false)),
        ("travel/expense-policy", (false, false)),
        ("", (false, false)),
        (TRAVEL, (true, false)),
    ] {
        let context =
            format!("两个匹配器分别认 {TRAVEL} 和 {office_scope}，拿 {candidate:?} 给它们比较");
        check(
            &context,
            expected,
            run(&context, || (travel(candidate), office(candidate))),
        );
    }
}

#[test]
fn matcher_owns_scope_without_copying() {
    let mut scope = format!("travel/{}@2", "长".repeat(LARGE));
    // 去掉多余的容量，into_boxed_str 这类写法才不会被迫重新申请
    scope.shrink_to_fit();
    let (candidate, other) = (scope.clone(), scope.replace("@2", "@3"));

    let context = "用一个很长的制度身份创建匹配器";
    let (matcher, copies, _) = large_memory(|| run(context, || scope_matcher(scope)));
    if copies > 0 {
        panic!(
            "{context}，文本被复制了\n期望：闭包用 move 拿走传进来的 String，不再复制\n实际：多申请了 {copies} 次同样大的内存"
        );
    }

    let context = "用这个匹配器比较很长的身份";
    let (answers, copies, _) = large_memory(|| {
        run(context, || {
            [&candidate, &other, &candidate, &other].map(|text| matcher(text))
        })
    });
    check(context, [true, false, true, false], answers);
    if copies > 0 {
        panic!(
            "{context}，文本被复制了\n期望：比较时只读闭包里的身份\n实际：4 次比较多申请了 {copies} 次同样大的内存"
        );
    }

    let ((), _, freed) = large_memory(|| drop(matcher));
    if freed == 0 {
        panic!(
            "匹配器已经清理，里面的制度身份还占着内存\n期望：身份归闭包所有，跟着闭包一起释放\n实际：这块内存没有归还，检查有没有用 leak 之类的办法让它永远留着"
        );
    }

    let lines = [&candidate, &other, &candidate].map(|scope| format!("WARN {scope} 300"));
    let mut scope = candidate.clone();
    scope.shrink_to_fit();
    let context = "用这个很长的身份筛选三行日志";
    let (total, copies, freed) = large_memory(|| {
        run(context, || {
            matching_amounts(lines.iter().map(String::as_str), scope).sum::<u32>()
        })
    });
    check(&format!("{context}，金额合计"), 600, total);
    if copies > 0 {
        panic!(
            "{context}，文本被复制了\n期望：管道拿走传进来的 String，每一行只拿它来比较。日志行也直接借用，整行和字段都不转成 String\n实际：3 行日志多申请了 {copies} 次同样大的内存"
        );
    }
    if freed == 0 {
        panic!(
            "管道已经用完，制度身份还占着内存\n期望：身份归管道里的闭包所有，跟着管道一起释放\n实际：这块内存没有归还，检查有没有用 leak 之类的办法让它永远留着"
        );
    }
}

#[test]
fn streams_only_matching_amounts() {
    let source = [
        "WARN finance/expense-policy@2 970",
        "WARN travel/expense-policy@2 720",
        "WARN travel/expense-policy@1 750",
        "WARN travel/expense-policy@2 unknown",
        "WARN travel/expense-policy@2 0",
        "INFO travel/expense-policy@2 610",
        "WARN travel/expense-policy@20 800",
        "WARN travel/expense-policy@2 675",
        "WARN travel/expense-policy@2 720",
    ];
    for (scope, expected) in [
        (TRAVEL, vec![720, 0, 675, 720]),
        (FINANCE, vec![970]),
        ("travel/expense-policy@20", vec![800]),
        ("travel/expense-policy@3", vec![]),
    ] {
        let context = format!("从混合日志里取 {scope} 的有效金额，保持原顺序和重复记录");
        let read = Cell::new(0);
        let values = run(&context, || {
            // 上限只用来挡住不停产出金额的实现
            matching_amounts(Source::new(&source, &read), scope.to_owned())
                .take(20)
                .collect::<Vec<_>>()
        });
        check(&context, expected, values);
    }
}

#[test]
fn reads_only_when_requested() {
    let mixed = [
        "INFO travel/expense-policy@2 600",
        "WARN travel/expense-policy@2 680",
        "WARN finance/expense-policy@2 900",
        "WARN travel/expense-policy@2 720",
        "WARN travel/expense-policy@2 810",
        "WARN finance/expense-policy@2 910",
        "INFO finance/expense-policy@2 100",
    ];
    // 每次取值后应拿到的金额，以及到那时为止读过的行数
    for (scope, expected) in [
        (
            TRAVEL,
            vec![(Some(680), 2), (Some(720), 4), (Some(810), 5), (None, 7)],
        ),
        (FINANCE, vec![(Some(900), 3), (Some(910), 6), (None, 7)]),
    ] {
        let read = Cell::new(0);
        let context = format!("为 {scope} 创建金额管道，还没有取值时读过的行数");
        let mut amounts = run(&context, || {
            matching_amounts(Source::new(&mixed, &read), scope.to_owned())
        });
        check(&context, 0, read.get());
        for (index, step) in expected.into_iter().enumerate() {
            let context = format!(
                "为 {scope} 第 {} 次取金额，拿到的金额和一共读过的行数",
                index + 1
            );
            let amount = run(&context, || amounts.next());
            check(&context, step, (amount, read.get()));
        }
    }
}

#[test]
fn counts_and_sums_amounts() {
    for (amounts, limit, (count, total)) in [
        (vec![720, 680], 8, (2, 1400)),
        (vec![u32::MAX, 1, 0], 3, (3, 4_294_967_296)),
        (vec![0, 0], 5, (2, 0)),
        (vec![5, 5, 5, 5], 3, (3, 15)),
        (vec![], 8, (0, 0)),
    ] {
        let context = format!("统计金额 {amounts:?}，上限 {limit}");
        check(
            &context,
            Stats { count, total },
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
        "WARN finance/expense-policy@2 910",
        "WARN travel/expense-policy@2 830",
    ];
    for (scope, limit, (count, total), expected_reads) in [
        (TRAVEL, 0, (0, 0), 0),
        (TRAVEL, 1, (1, 680), 2),
        (TRAVEL, 2, (2, 1400), 4),
        (TRAVEL, 3, (3, 2210), 5),
        (FINANCE, 1, (1, 900), 1),
        (FINANCE, 2, (2, 1810), 6),
    ] {
        let read = Cell::new(0);
        let context = format!("统计 {scope} 的前 {limit} 条匹配，检查统计和已读行数");
        let stats = run(&context, || {
            summarize(
                matching_amounts(Source::new(&rows, &read), scope.to_owned()),
                limit,
            )
        });
        check(
            &context,
            (Stats { count, total }, expected_reads),
            (stats, read.get()),
        );
    }
}
