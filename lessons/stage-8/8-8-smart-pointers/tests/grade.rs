use std::alloc::{GlobalAlloc, Layout, System};
use std::env;
use std::fmt::Debug;
use std::fs;
use std::marker::PhantomData;
use std::panic::{AssertUnwindSafe, UnwindSafe, catch_unwind, set_hook, take_hook};
use std::path::Path;
use std::process::Command;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Barrier, Mutex, MutexGuard, Once, PoisonError, mpsc};
use std::thread;
use std::time::Duration;

use policy_cache::{LocalCache, PolicyId, PolicySource, ThreadCache};

/// 只等到这里就判为卡住，正确的实现用不到。
const STUCK_AFTER: Duration = Duration::from_secs(6);

/// 达到这个字节数的内存才计数，日常打印和小表不算。
const LARGE: usize = 60_000;
static LARGE_ALIVE: AtomicUsize = AtomicUsize::new(0);
static LARGE_ALLOCS: AtomicUsize = AtomicUsize::new(0);

struct Counting;

unsafe impl GlobalAlloc for Counting {
    unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
        if layout.size() >= LARGE {
            LARGE_ALIVE.fetch_add(1, Ordering::SeqCst);
            LARGE_ALLOCS.fetch_add(1, Ordering::SeqCst);
        }
        unsafe { System.alloc(layout) }
    }

    unsafe fn dealloc(&self, pointer: *mut u8, layout: Layout) {
        if layout.size() >= LARGE {
            LARGE_ALIVE.fetch_sub(1, Ordering::SeqCst);
        }
        unsafe { System.dealloc(pointer, layout) }
    }
}

#[global_allocator]
static ALLOCATOR: Counting = Counting;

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

/// 练习代码 panic 之后的说明。几条线程先后 panic 时，第一条才是原因。
fn crashed(detail: &str) -> ! {
    let place = crashes()
        .first()
        .cloned()
        .unwrap_or_else(|| "位置不在 src 里，加 --verbose 看完整的调用栈".to_owned());
    let expected = if place.contains("RefCell already mutably borrowed") {
        "写守卫还在时不再另外借用，查询和插入都用手上这个守卫"
    } else if place.contains("RefCell already borrowed") {
        "先让前面的守卫离开作用域再写入，或用一次写借用完成查询与插入"
    } else {
        "查询正常结束并返回结果"
    };
    panic!("{detail}，程序中断了\n期望：{expected}\n实际：运行中发生 panic\n{place}");
}

fn check<T: Debug + PartialEq>(detail: &str, expected: T, actual: T) {
    if expected != actual {
        panic!("{detail}\n期望：{expected:?}\n实际：{actual:?}");
    }
}

fn observe<T>(detail: &str, run: impl FnOnce() -> T) -> T {
    watch_crashes();
    catch_unwind(AssertUnwindSafe(run)).unwrap_or_else(|_| crashed(detail))
}

/// 在另一条线程里执行。死锁的实现不会返回，等到时限就判失败，不让整次判题一直等。
fn finish_in_time<T: Send + 'static>(
    detail: &str,
    stuck: &str,
    run: impl FnOnce() -> T + Send + 'static,
) -> T {
    // 已经卡住过一次的实现，后面不必每条都等满。
    static STUCK_BEFORE: AtomicBool = AtomicBool::new(false);
    let limit = if STUCK_BEFORE.load(Ordering::SeqCst) {
        STUCK_AFTER / 2
    } else {
        STUCK_AFTER
    };

    watch_crashes();
    let (sender, receiver) = mpsc::channel();
    thread::spawn(move || {
        let _ = sender.send(catch_unwind(AssertUnwindSafe(run)));
    });
    match receiver.recv_timeout(limit) {
        Ok(result) => result.unwrap_or_else(|_| crashed(detail)),
        Err(_) => {
            STUCK_BEFORE.store(true, Ordering::SeqCst);
            panic!("{detail}，一直没有返回\n期望：查询很快结束\n实际：{stuck}")
        }
    }
}

const LOCKED_TWICE: &str = "程序卡住了，多半是死锁：同一条线程拿着锁又去拿同一把锁。检查锁的守卫是不是还没离开作用域，match 后面的 lock() 会占到整个 match 结束";

fn travel(version: &str) -> PolicyId {
    PolicyId::new("travel", "expense-policy", version)
}

fn distinct_policies() -> [(PolicyId, u32); 7] {
    [
        (travel("v1"), 500),
        (travel("v2"), 650),
        (PolicyId::new("finance", "expense-policy", "v2"), 380),
        (PolicyId::new("travel", "visitor-policy", "v2"), 220),
        (PolicyId::new("a/b", "c", "d"), 350),
        (PolicyId::new("a", "b/c", "d"), 700),
        (PolicyId::new("travel", "restricted-policy", "v1"), 0),
    ]
}

#[test]
fn source_queries_full_identity() {
    let entries = distinct_policies();
    let source = entries
        .iter()
        .fold(PolicySource::End, |source, (id, rate)| {
            source.prepend(id.clone(), *rate)
        });
    for (id, rate) in entries {
        let detail = format!("查询 {id:?} 时需匹配完整身份");
        check(&detail, Some(rate), observe(&detail, || source.find(&id)));
    }
}

#[test]
fn source_follows_fallback() {
    let first = PolicyId::new("ops", "visiting", "beta");
    let last = PolicyId::new("ops", "visiting", "alpha");
    let source = PolicySource::End
        .prepend(last.clone(), 433)
        .prepend(first, 511);
    let detail = "第一个节点不匹配时，继续查找后续节点";
    check(detail, Some(433), observe(detail, || source.find(&last)));
    let source = source.prepend(last.clone(), 950);
    let detail = "链上有多个身份相同的节点时，返回最先匹配的额度";
    check(detail, Some(950), observe(detail, || source.find(&last)));
    let detail = "链表走到末尾还未命中时返回空结果";
    let missing = PolicyId::new("ops", "visiting", "missing");
    check(detail, None, observe(detail, || source.find(&missing)));
}

#[test]
fn local_hits_skip_loader() {
    for rate in [617, 0] {
        let detail = format!("缓存已存额度 {rate}，同一单线程句柄再次查询时应跳过加载");
        let values = finish_in_time(&detail, LOCKED_TWICE, move || {
            let cache = LocalCache::default();
            let mut loads = 0;
            let first = cache.get_or_load(travel("v2"), || {
                loads += 1;
                rate
            });
            let second = cache.get_or_load(travel("v2"), || {
                loads += 1;
                918
            });
            (first, second, loads)
        });
        check(
            &format!("{detail}（两次的额度、加载次数）"),
            (rate, rate, 1),
            values,
        );
    }
}

#[test]
fn local_clones_share_entries() {
    let detail = "单线程缓存克隆出两个句柄，再另建一份缓存";
    let (shared, separate, kept) = finish_in_time(detail, LOCKED_TWICE, || {
        let original = LocalCache::default();
        let (form, sidebar) = (original.clone(), original.clone());
        form.get_or_load(travel("v1"), || 527);
        sidebar.get_or_load(travel("v2"), || 675);
        let shared = (
            sidebar.get_or_load(travel("v1"), || 0),
            form.get_or_load(travel("v2"), || 0),
        );

        let other = LocalCache::default();
        let separate = (
            form.get_or_load(travel("v1"), || 690),
            other.get_or_load(travel("v1"), || 690),
        );

        drop((original, form, other));
        (shared, separate, sidebar.get_or_load(travel("v2"), || 0))
    });
    check(
        "从空缓存克隆的两个句柄应看到彼此写入的条目",
        (527, 675),
        shared,
    );
    check(
        "同线程独立创建的缓存应分别保存同一键的额度",
        (527, 690),
        separate,
    );
    check("原句柄离开后，仍存在的克隆应保留同一份缓存", 675, kept);
}

#[test]
fn local_keeps_policy_keys_distinct() {
    let detail = "单线程缓存先后存入七条身份不同的制度，再逐条重读";
    let (first, again) = finish_in_time(detail, LOCKED_TWICE, || {
        let cache = LocalCache::default();
        let entries = distinct_policies();
        let first = entries
            .clone()
            .map(|(id, rate)| cache.get_or_load(id, || rate));
        (first, entries.map(|(id, _)| cache.get_or_load(id, || 0)))
    });
    for (index, (id, rate)) in distinct_policies().into_iter().enumerate() {
        check(
            &format!("首次加载 {id:?} 时，身份不同的已有条目不能干扰结果"),
            rate,
            first[index],
        );
        check(
            &format!("从缓存重读 {id:?} 时，应返回自己的额度"),
            rate,
            again[index],
        );
    }
}

/// 编译时就能知道 `T` 能不能送进别的线程：能送时用第一个 `can_send`，不能送时用第二个。
struct Probe<T>(PhantomData<T>);

#[allow(dead_code)]
impl<T: Send> Probe<T> {
    fn can_send(&self) -> bool {
        true
    }
}

/// `RefCell`、`Cell` 没有加锁，不满足 `UnwindSafe`；满足它又能修改的，里面是锁或原子类型。
#[allow(dead_code)]
impl<T: UnwindSafe> Probe<T> {
    fn has_lock(&self) -> bool {
        true
    }
}

trait StaysInThread {
    fn can_send(&self) -> bool;
    fn has_lock(&self) -> bool;
}

impl<T> StaysInThread for Probe<T> {
    fn can_send(&self) -> bool {
        false
    }

    fn has_lock(&self) -> bool {
        false
    }
}

#[test]
fn local_cache_stays_in_one_thread() {
    if Probe::<LocalCache>(PhantomData).can_send() {
        panic!(
            "检查 LocalCache 能不能送进别的线程\n期望：不能。它只在一条线程里用，用 Rc 共享、用 RefCell 修改，不必付原子计数和加锁的代价\n实际：能送。检查它是不是用了 Arc、Mutex，或者直接用了 ThreadCache"
        );
    }
    if Probe::<LocalCache>(PhantomData).has_lock() {
        panic!(
            "检查 LocalCache 里有没有锁\n期望：没有。它只在一条线程里用，用 RefCell 修改，不必付加锁的代价\n实际：有。检查它是不是用了 Mutex、RwLock"
        );
    }
}

/// 两条线程查同一个键。加载函数一直停在门闩前，两条线程有充分的时间都查到空缺。
fn load_behind_gate() -> (Vec<u32>, [Option<u32>; 2]) {
    let cache = ThreadCache::default();
    let ready = Arc::new(Barrier::new(3));
    let (loading, loads) = mpsc::channel();
    let workers = [511, 822].map(|rate| {
        let (release, released) = mpsc::channel::<()>();
        let (worker, ready, loading) = (cache.clone(), Arc::clone(&ready), loading.clone());
        let handle = thread::spawn(move || {
            ready.wait();
            worker.get_or_load(travel("v1"), || {
                let _ = loading.send(rate);
                let _ = released.recv();
                rate
            })
        });
        (release, handle)
    });
    drop(loading);
    ready.wait();

    // 两个工作线程都已抵达查询入口。错误实现会在写回前发出第二次加载事件。
    // 等待上限只负责打开门闩，最终用加载次数和实际返回值判定。
    let mut loaded_rates = Vec::new();
    for _ in 0..2 {
        let Ok(rate) = loads.recv_timeout(Duration::from_secs(2)) else {
            break;
        };
        loaded_rates.push(rate);
    }
    let outcomes = workers
        .map(|(release, handle)| {
            drop(release);
            handle
        })
        .map(|handle| handle.join().ok());
    loaded_rates.extend(loads.try_iter());
    (loaded_rates, outcomes)
}

/// 四条线程同时查同一个键，换新缓存反复跑。返回加载不是恰好一次的那一轮的次数。
fn race_for_one_key(rounds: usize) -> Option<usize> {
    for _ in 0..rounds {
        let cache = ThreadCache::default();
        let (loads, ready) = (AtomicUsize::new(0), Barrier::new(4));
        thread::scope(|scope| {
            for _ in 0..4 {
                let (worker, loads, ready) = (cache.clone(), &loads, &ready);
                scope.spawn(move || {
                    ready.wait();
                    worker.get_or_load(travel("v2"), || {
                        loads.fetch_add(1, Ordering::SeqCst);
                        thread::yield_now();
                        650
                    })
                });
            }
        });
        let loads = loads.into_inner();
        if loads != 1 {
            return Some(loads);
        }
    }
    None
}

#[test]
fn threads_load_same_key_once() {
    let detail = "两个线程查同一条未缓存规则时，应共用一次加载的结果";
    let (loaded, outcomes) = finish_in_time(detail, LOCKED_TWICE, load_behind_gate);
    if outcomes.contains(&None) {
        crashed(detail);
    }
    check(&format!("{detail}（加载次数）"), 1, loaded.len());
    check(
        &format!("{detail}（两个线程拿到的额度）"),
        [Some(loaded[0]); 2],
        outcomes,
    );

    let detail = "四个线程同时查同一条未缓存规则，换新缓存反复跑";
    let wrong = finish_in_time(detail, LOCKED_TWICE, || race_for_one_key(300));
    if let Some(loads) = wrong {
        let actual = if loads == 0 {
            "有一轮一次都没加载就拿到了额度，新缓存里已经有别的缓存的条目。表要跟着缓存走，不要放在 static 里共用".to_owned()
        } else {
            format!("有一轮加载了 {loads} 次，加载之后放开过锁，别的线程在写回之前查到了空缺")
        };
        panic!(
            "{detail}\n期望：每一轮都只加载 1 次，查缓存、加载、写回在同一次持锁里\n实际：{actual}"
        );
    }
}

#[test]
fn thread_clones_preserve_policy_keys() {
    let detail = "多个线程填入的条目应保存在同一份缓存，同时按完整身份区分";
    let entries = distinct_policies();
    let filled = entries.clone();
    let cache = finish_in_time(detail, LOCKED_TWICE, move || {
        let cache = ThreadCache::default();
        let handles = filled.map(|(id, rate)| {
            let worker = cache.clone();
            thread::spawn(move || worker.get_or_load(id, || rate))
        });
        for handle in handles {
            handle.join().expect("工作线程应当返回额度");
        }
        cache
    });
    for (id, rate) in entries {
        let detail = format!("线程汇合后读取 {id:?} 时，应看到对应的已缓存值（额度、加载次数）");
        let reader = cache.clone();
        let cached = finish_in_time(&detail, LOCKED_TWICE, move || {
            let mut loads = 0;
            let rate = reader.get_or_load(id, || {
                loads += 1;
                u32::MAX
            });
            (rate, loads)
        });
        check(&detail, (rate, 0), cached);
    }
}

#[test]
fn threads_own_separate_caches() {
    let detail = "独立构造的线程缓存不可串用相同制度的缓存值";
    let actual = finish_in_time(detail, LOCKED_TWICE, || {
        let (first, second) = (ThreadCache::default(), ThreadCache::default());
        let other = thread::spawn(move || first.get_or_load(travel("v2"), || 621));
        let first_rate = other.join().expect("工作线程应当返回额度");
        (first_rate, second.get_or_load(travel("v2"), || 639))
    });
    check(detail, (621, 639), actual);

    let detail = "一份缓存正在加载时，去查另一份独立的缓存";
    let stuck = "程序卡住了：两份缓存在抢同一把锁。锁要跟着缓存走，不要放进 static 给所有缓存共用";
    let actual = finish_in_time(detail, stuck, || {
        let (company, travel_only) = (ThreadCache::default(), ThreadCache::default());
        company.get_or_load(travel("v1"), || {
            travel_only.get_or_load(travel("v1"), || 480) + 20
        })
    });
    check(detail, 500, actual);
}

/// 表里先放一条很长的身份，再查另一条短的，前后两次都不该动到长的那条。
fn copies_while_querying(get_or_load: impl Fn(PolicyId, u32) -> u32) -> (u32, u32, usize) {
    let library = "长".repeat(LARGE);
    get_or_load(PolicyId::new(&library, "expense-policy", "v1"), 500);
    let before = LARGE_ALLOCS.load(Ordering::SeqCst);
    let missed = get_or_load(travel("v2"), 650);
    let hit = get_or_load(travel("v2"), 0);
    (
        missed,
        hit,
        LARGE_ALLOCS.load(Ordering::SeqCst).saturating_sub(before),
    )
}

#[test]
fn queries_leave_other_entries_alone() {
    let query = "表里已有一条身份很长的制度，再查两次另一条制度";
    let local = finish_in_time(&format!("单线程缓存：{query}"), LOCKED_TWICE, || {
        let cache = LocalCache::default();
        copies_while_querying(|id, rate| cache.get_or_load(id, || rate))
    });
    let shared = finish_in_time(&format!("线程缓存：{query}"), LOCKED_TWICE, || {
        let cache = ThreadCache::default();
        copies_while_querying(|id, rate| cache.get_or_load(id, || rate))
    });
    for (name, (missed, hit, copies)) in [("单线程缓存", local), ("线程缓存", shared)] {
        check(
            &format!("{name}：{query}，两次的额度"),
            (650, 650),
            (missed, hit),
        );
        if copies > 0 {
            panic!(
                "{name}：{query}，原有的条目被复制了\n期望：通过守卫直接改原来的表，不碰别的条目\n实际：长的那条被复制了 {copies} 次，检查有没有对 HashMap 调用 clone"
            );
        }
    }
}

/// 用一个很长的库名填缓存，两个句柄都离开后，应当没有大块内存留下。
fn released(name: &str, hits: (u32, u32, u32), left: usize) {
    check(
        &format!("{name}的两个句柄先后查同一条制度（两次的额度、加载次数）"),
        (500, 500, 1),
        hits,
    );
    if left > 0 {
        panic!(
            "{name}的句柄都已经离开，条目还占着内存\n期望：最后一个句柄离开时，表和条目一起释放\n实际：还有 {left} 份制度身份没有归还，检查有没有互相持有的 Rc 或 Arc、leak，或者放在 static、thread_local 里的表"
        );
    }
}

/// 用 rustc 单独检查一遍练习代码，禁止 unsafe。
fn forbid_unsafe() {
    let out = env::temp_dir().join(format!("mll-8-8-{}.rmeta", std::process::id()));
    let checked = Command::new(env::var_os("RUSTC").unwrap_or_else(|| "rustc".into()))
        .current_dir(env!("CARGO_MANIFEST_DIR"))
        .args(["--edition=2024", "--crate-type=lib", "--crate-name=probe"])
        .args(["--emit=metadata", "--color=never", "--error-format=short"])
        .args(["-F", "unsafe_code", "-o"])
        .arg(&out)
        .arg("src/lib.rs")
        .output();
    let _ = fs::remove_file(&out);
    let checked = checked.unwrap_or_else(|error| {
        panic!("判题准备失败：启动 rustc\n期望：Rust 工具链可用\n实际：{error}")
    });
    if !checked.status.success() {
        let diagnostics = String::from_utf8_lossy(&checked.stderr);
        let places: Vec<&str> = diagnostics
            .lines()
            .filter(|line| line.contains(": error"))
            .collect();
        panic!(
            "缓存用了 unsafe，编译器不再检查谁能同时改这张表\n期望：用 Rc、RefCell、Arc、Mutex 这些标准库类型实现，不写 unsafe\n实际：\n{}",
            places.join("\n")
        );
    }
}

#[test]
fn entries_released_with_last_handle() {
    forbid_unsafe();
    // 判题自己的这份文本一直留着，只比较前后差了多少
    let library: &'static str = "长".repeat(LARGE).leak();

    // 在同一条线程里、句柄离开后马上数。等线程结束，thread_local 里的表也会跟着释放，就看不出来了
    let alive = || LARGE_ALIVE.load(Ordering::SeqCst);
    let detail = "单线程缓存的两个句柄先后离开";
    let (hits, left) = finish_in_time(detail, LOCKED_TWICE, move || {
        let before = alive();
        let first = LocalCache::default();
        let second = first.clone();
        let mut loads = 0;
        let mut query = |cache: LocalCache| {
            cache.get_or_load(PolicyId::new(library, "expense-policy", "v1"), || {
                loads += 1;
                500
            })
        };
        let rates = (query(first), query(second));
        ((rates.0, rates.1, loads), alive().saturating_sub(before))
    });
    released("单线程缓存", hits, left);

    let detail = "线程缓存的两个句柄先后离开";
    let (hits, left) = finish_in_time(detail, LOCKED_TWICE, move || {
        let before = alive();
        let first = ThreadCache::default();
        let second = first.clone();
        let mut loads = 0;
        let mut query = |cache: ThreadCache| {
            cache.get_or_load(PolicyId::new(library, "expense-policy", "v1"), || {
                loads += 1;
                500
            })
        };
        let rates = (query(first), query(second));
        ((rates.0, rates.1, loads), alive().saturating_sub(before))
    });
    released("线程缓存", hits, left);
}
