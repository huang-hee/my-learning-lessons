use lesson_8_10_threads_concurrency::{
    BatchError, CheckError, CheckResult, Claim, Progress, QUEUE_LIMIT, Summary, check_claim,
    process, process_stream,
};
use std::{
    cell::RefCell,
    collections::HashSet,
    fmt::Debug,
    panic::{AssertUnwindSafe, catch_unwind, resume_unwind, set_hook, take_hook},
    path::Path,
    sync::{
        Arc, Barrier, Condvar, Mutex, MutexGuard, Once, PoisonError,
        atomic::{AtomicBool, AtomicUsize, Ordering},
        mpsc,
    },
    thread,
    time::Duration,
};

const WORKER_WAIT: Duration = Duration::from_secs(2);
const BATCH_WAIT: Duration = Duration::from_secs(4);

struct SignalOnDrop(mpsc::Sender<()>);

impl Drop for SignalOnDrop {
    fn drop(&mut self) {
        let _ = self.0.send(());
    }
}

thread_local! {
    static SIGNAL_ON_WORKER_EXIT: RefCell<Option<SignalOnDrop>> = const { RefCell::new(None) };
}

fn travel(version: u32, nightly_yuan: u32) -> Claim<'static> {
    Claim {
        library: "travel",
        document: "expense-policy",
        version,
        nightly_yuan,
    }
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

/// 失败时，练习代码里如果有过 panic，把位置和原文接在「实际」后面。
fn crash_note() -> String {
    match crashes().first() {
        Some(crash) => format!("\n运行中练习代码 panic 过：\n{crash}"),
        None => String::new(),
    }
}

fn verify<T: Debug + PartialEq>(message: &str, actual: T, expected: T) {
    if actual != expected {
        panic!(
            "{message}\n期望：{expected:?}\n实际：{actual:?}{}",
            crash_note()
        );
    }
}

fn verify_that(ok: bool, message: &str, expected: &str, actual: impl std::fmt::Display) {
    if !ok {
        panic!(
            "{message}\n期望：{expected}\n实际：{actual}{}",
            crash_note()
        );
    }
}

/// 在另一条线程里执行，一直不返回就按 `stuck` 判失败。
fn finish_in_time<T: Send + 'static>(
    stuck: &str,
    escaped: &str,
    run: impl FnOnce() -> T + Send + 'static,
) -> T {
    // 已经卡住过一次的实现，后面不必每条都等满。
    static STUCK_BEFORE: AtomicBool = AtomicBool::new(false);
    let limit = if STUCK_BEFORE.load(Ordering::Relaxed) {
        Duration::from_secs(1)
    } else {
        BATCH_WAIT
    };

    watch_crashes();
    let (sender, receiver) = mpsc::channel();
    let driver = thread::spawn(move || {
        let _ = sender.send(catch_unwind(AssertUnwindSafe(run)));
    });

    // 等待上限只用于结束卡住的实现。成功由核对结果和同步事件决定。
    match receiver.recv_timeout(limit) {
        Ok(result) => {
            driver.join().expect("判题线程应正常退出");
            result.unwrap_or_else(|_| {
                let place = crashes().first().cloned().unwrap_or_else(|| {
                    "没有停在练习代码的某一行，多半是 thread::scope 里还有 panic 的线程没有逐条 join"
                        .to_owned()
                });
                panic!("{escaped}\n实际：panic 传到了调用方\n{place}")
            })
        }
        Err(_) => {
            STUCK_BEFORE.store(true, Ordering::Relaxed);
            panic!("{stuck}\n实际：等到时限也没有返回{}", crash_note())
        }
    }
}

fn checked_process<F>(claims: Vec<Claim<'static>>, check: F) -> Result<Vec<CheckResult>, BatchError>
where
    F: Fn(&Claim<'_>) -> CheckResult + Send + Sync + 'static,
{
    finish_in_time(
        "批量核对一直未返回\n期望：发送端关闭后结束接收并等待线程",
        "process 自己 panic 了，先看下面标出的那一行。如果是 join 那一行，请检查它的 Err，并继续等待其他工作线程\n期望：用 Result 返回成功或批次错误",
        move || process(&claims, check),
    )
}

fn checked_stream<F>(
    claims: impl Iterator<Item = Claim<'static>> + Send + 'static,
    check: F,
) -> (Result<Summary, BatchError>, Vec<Summary>)
where
    F: Fn(&Claim<'_>) -> CheckResult + Send + Sync + 'static,
{
    finish_in_time(
        "边取边核对一直未返回\n期望：取完后关闭发送端；工作线程都退出后，接收端也要全部释放，send 才会返回 Err",
        "process_stream 自己 panic 了，先看下面标出的那一行。如果是 join 那一行，请检查它的 Err，并继续等待其他工作线程\n期望：用 Result 返回汇总或批次错误",
        move || {
            let progress = Progress::default();
            let notified = Mutex::new(Vec::new());
            let result = process_stream(claims, &progress, check, |summary| {
                notified.lock().expect("判题锁应正常取得").push(summary);
            });
            let notified = notified.into_inner().expect("判题锁应正常取得");
            (result, notified)
        },
    )
}

#[test]
fn travel_limits() {
    verify(
        "差旅制度限额核对失败",
        [
            check_claim(&travel(1, 500)),
            check_claim(&travel(1, 480)),
            check_claim(&travel(2, 650)),
            check_claim(&travel(2, 540)),
        ],
        [Ok(500), Ok(500), Ok(650), Ok(650)],
    );
}

#[test]
fn policy_identity() {
    // 库名借自运行时才有的文本，不是写在源码里的常量。
    let line = String::from("finance,420");
    let finance = Claim {
        library: line.split(',').next().expect("示例里有逗号"),
        ..travel(1, 420)
    };
    let other_document = Claim {
        document: "meal-policy",
        ..finance
    };
    let other_library = Claim {
        library: "legal",
        ..finance
    };
    verify(
        "命中了另一份同名制度，或把未知制度当成已知制度",
        [
            check_claim(&finance),
            check_claim(&other_library),
            check_claim(&other_document),
            check_claim(&travel(99, 420)),
        ],
        [
            Ok(420),
            Err(CheckError::UnknownPolicy),
            Err(CheckError::UnknownPolicy),
            Err(CheckError::UnknownPolicy),
        ],
    );
}

#[test]
fn reported_over_limit() {
    verify(
        "超额时应把金额和对应版本的限额一起返回",
        [check_claim(&travel(1, 501)), check_claim(&travel(2, 651))],
        [
            Err(CheckError::OverLimit {
                claimed: 501,
                limit: 500,
            }),
            Err(CheckError::OverLimit {
                claimed: 651,
                limit: 650,
            }),
        ],
    );
}

#[test]
fn ordered_batch() {
    verify(
        "只收到一条申请时也要核对一次并返回这一条结果",
        checked_process(vec![travel(2, 540)], check_claim),
        Ok(vec![Ok(650)]),
    );

    let (worker_exited, wait_for_worker) = mpsc::channel();
    let wait_for_worker = Mutex::new(wait_for_worker);
    verify(
        "后面的核对先完成时，请仍按输入位置返回结果",
        checked_process(
            (101..=104).map(|amount| travel(1, amount)).collect(),
            move |claim| {
                if claim.nightly_yuan == 101 {
                    // 等任意处理后续申请的线程结束，让它能在首条核对返回前发出结果。
                    // 工作方式不同、没有收到退出信号时也只核对最终结果。
                    let _ = wait_for_worker
                        .lock()
                        .expect("判题锁应正常取得")
                        .recv_timeout(WORKER_WAIT);
                } else {
                    SIGNAL_ON_WORKER_EXIT.with_borrow_mut(|signal| {
                        signal.get_or_insert_with(|| SignalOnDrop(worker_exited.clone()));
                    });
                }
                Ok(claim.nightly_yuan)
            },
        ),
        Ok(vec![Ok(101), Ok(102), Ok(103), Ok(104)]),
    );

    let claims = vec![
        travel(1, 610),
        travel(2, 610),
        travel(9, 120),
        travel(1, 310),
        travel(2, 610),
        travel(2, 230),
        travel(1, 550),
    ];
    let mut expected_calls: Vec<_> = claims.iter().map(|c| (c.version, c.nightly_yuan)).collect();
    expected_calls.sort_unstable();
    let calls = Arc::new(Mutex::new(Vec::new()));
    let calls_in_worker = Arc::clone(&calls);
    verify(
        "批量结果和输入位置不一致，请把成功结果和单条错误都放回原位置",
        checked_process(claims, move |claim| {
            calls_in_worker
                .lock()
                .expect("判题锁应正常取得")
                .push((claim.version, claim.nightly_yuan));
            match (claim.version, claim.nightly_yuan) {
                (1, 610) => Err(CheckError::OverLimit {
                    claimed: 610,
                    limit: 500,
                }),
                (9, _) => Err(CheckError::UnknownPolicy),
                (version, amount) => Ok(amount + version),
            }
        }),
        Ok(vec![
            Err(CheckError::OverLimit {
                claimed: 610,
                limit: 500,
            }),
            Ok(612),
            Err(CheckError::UnknownPolicy),
            Ok(311),
            Ok(612),
            Ok(232),
            Ok(551),
        ]),
    );
    let mut calls = calls.lock().expect("判题锁应正常取得");
    calls.sort_unstable();
    verify(
        "核对次数不符，请让每条输入只调用一次核对函数，重复申请也要逐条调用",
        calls.as_slice(),
        expected_calls.as_slice(),
    );
    verify(
        "两条核对结果应按输入位置返回",
        checked_process(vec![travel(1, 101), travel(2, 102)], |claim| {
            Ok(claim.nightly_yuan)
        }),
        Ok(vec![Ok(101), Ok(102)]),
    );
}

#[test]
fn overlapping_workers() {
    let gate = Arc::new((Mutex::new(Vec::new()), Condvar::new()));
    let inside_check = Arc::clone(&gate);
    let met_peer = Arc::new(AtomicUsize::new(0));
    let met_peer_in_worker = Arc::clone(&met_peer);
    let _ = checked_process(vec![travel(1, 101), travel(2, 102)], move |claim| {
        let (arrivals, changed) = &*inside_check;
        let mut arrivals = arrivals.lock().expect("判题锁应正常取得");
        arrivals.push(thread::current().id());
        changed.notify_all();
        let (arrivals, _) = changed
            .wait_timeout_while(arrivals, WORKER_WAIT, |ids| ids.len() < 2)
            .expect("判题锁应正常取得");
        if arrivals.len() == 2 {
            met_peer_in_worker.fetch_add(1, Ordering::Relaxed);
        }
        Ok(claim.nightly_yuan)
    });

    let ids = gate.0.lock().expect("判题锁应正常取得");
    let threads: HashSet<_> = ids.iter().collect();
    verify_that(
        ids.len() == 2 && threads.len() == 2,
        "两条核对需要分别在不同工作线程执行",
        "2 条申请由 2 条不同的线程各核对一条",
        format_args!("核对了 {} 条，用了 {} 条线程", ids.len(), threads.len()),
    );
    let met_peer = met_peer.load(Ordering::Relaxed);
    verify_that(
        met_peer == 2,
        "至少一条核对等待同伴超时，请先启动两条工作线程，再等待它们结束",
        "两条核对同时在进行，都等到了对方",
        format_args!("只有 {met_peer} 条等到了对方"),
    );

    let ids = Arc::new(Mutex::new(HashSet::new()));
    let ids_in_worker = Arc::clone(&ids);
    let claims = (101..=104).map(|amount| travel(1, amount)).collect();
    let _ = checked_process(claims, move |claim| {
        ids_in_worker
            .lock()
            .expect("判题锁应正常取得")
            .insert(thread::current().id());
        Ok(claim.nightly_yuan)
    });
    let worker_count = ids.lock().expect("判题锁应正常取得").len();
    if !(1..=2).contains(&worker_count) {
        panic!(
            "处理多条申请时，工作线程数量不符，请限制实际执行核对的线程数\n期望：1 或 2 条工作线程\n实际：{worker_count} 条工作线程"
        );
    }
}

#[test]
fn panic_after_cleanup() {
    let (unwind_started, wait_for_unwind) = mpsc::channel();
    let wait_for_unwind = Mutex::new(wait_for_unwind);
    let peer_finished = Arc::new(AtomicBool::new(false));
    let finished_in_worker = Arc::clone(&peer_finished);

    let result = checked_process(vec![travel(1, 120), travel(2, 180)], move |claim| {
        if claim.version == 1 {
            let _unwind_signal = SignalOnDrop(unwind_started.clone());
            resume_unwind(Box::new("模拟工作线程内部异常"));
        }

        if wait_for_unwind
            .lock()
            .expect("判题锁应正常取得")
            .recv_timeout(WORKER_WAIT)
            .is_ok()
        {
            finished_in_worker.store(true, Ordering::Release);
        }
        Ok(650)
    });
    verify(
        "工作线程中的 panic 没有转换成批次错误",
        result,
        Err(BatchError::WorkerPanicked),
    );
    verify_that(
        peer_finished.load(Ordering::Acquire),
        "批次在另一条核对结束之前就返回了",
        "一条线程 panic 后，等另一条也核对完再返回",
        "返回时另一条还没核对完",
    );

    let result = checked_process(vec![travel(1, 120), travel(2, 180)], |_| {
        resume_unwind(Box::new("模拟两条工作线程都发生异常"))
    });
    verify(
        "两条工作线程都 panic 时仍应返回批次错误，请逐一处理 join 的结果",
        result,
        Err(BatchError::WorkerPanicked),
    );
}

#[test]
fn empty_batch() {
    verify(
        "空批次不应启动核对",
        checked_process(Vec::new(), |_| panic!("空输入时不应调用核对函数")),
        Ok(Vec::new()),
    );
}

fn total(summary: Summary) -> usize {
    summary.passed + summary.failed
}

#[test]
fn progress_under_contention() {
    let seen = finish_in_time(
        "通知还没返回就卡住了，请先放开锁，再调用 notify\n期望：notify 里可以调用 snapshot 读到这次记录之后的进度",
        "记录进度时 panic 了，先看下面标出的那一行。如果是 snapshot 里的 lock，请先放开锁，再调用 notify\n期望：notify 里可以调用 snapshot",
        || {
            let progress = Progress::default();
            let seen = Mutex::new(Vec::new());
            for result in [Ok(500), Err(CheckError::UnknownPolicy), Ok(650)] {
                progress.record(&result, |summary| {
                    seen.lock()
                        .expect("判题锁应正常取得")
                        .push((summary, progress.snapshot()));
                });
            }
            seen.into_inner().expect("判题锁应正常取得")
        },
    );
    let expected: Vec<_> = [(1, 0), (1, 1), (2, 1)]
        .into_iter()
        .map(|(passed, failed)| Summary { passed, failed })
        .map(|summary| (summary, summary))
        .collect();
    verify(
        "一条线程依次记录通过、未通过、通过时，通知和进度不对",
        seen,
        expected,
    );

    const THREADS: usize = 8;
    const EACH: usize = 3000;
    let (progress, totals) = finish_in_time(
        "多条线程同时记录进度时一直没有结束\n期望：每次记录都能取得锁并放开",
        "多条线程同时记录进度时 panic 了，先看下面标出的那一行\n期望：正常记录",
        || {
            let progress = Progress::default();
            let start = Barrier::new(THREADS);
            let totals = thread::scope(|scope| {
                let workers: Vec<_> = (0..THREADS)
                    .map(|_| {
                        scope.spawn(|| {
                            let totals = Mutex::new(Vec::with_capacity(EACH));
                            start.wait();
                            for index in 0..EACH {
                                let result = if index % 3 == 0 {
                                    Err(CheckError::UnknownPolicy)
                                } else {
                                    Ok(500)
                                };
                                progress.record(&result, |summary| {
                                    totals
                                        .lock()
                                        .expect("判题锁应正常取得")
                                        .push(total(summary));
                                });
                            }
                            totals.into_inner().expect("判题锁应正常取得")
                        })
                    })
                    .collect();
                workers
                    .into_iter()
                    .flat_map(|worker| worker.join().expect("记录线程应正常退出"))
                    .collect::<Vec<_>>()
            });
            (progress.snapshot(), totals)
        },
    );
    verify(
        "8 条线程各记录 3000 条，合计少了，请在同一次持锁里完成读取、加一和写回",
        progress,
        Summary {
            passed: THREADS * EACH / 3 * 2,
            failed: THREADS * EACH / 3,
        },
    );
    let mut distinct = totals;
    distinct.sort_unstable();
    distinct.dedup();
    verify_that(
        distinct.len() == THREADS * EACH && distinct.last() == Some(&(THREADS * EACH)),
        "两次通知带着同一个合计，请把刚改完的那份汇总在持锁时复制出来，再交给 notify",
        "24000 次通知的合计是 1 到 24000，各不相同",
        format_args!(
            "只有 {} 种不同的合计，最大是 {}",
            distinct.len(),
            distinct.last().copied().unwrap_or_default()
        ),
    );
}

/// 每次被取走一条就计数，并记下「取走但还没核对完」的最大条数。
struct Counted {
    amounts: std::ops::Range<u32>,
    taken: Arc<AtomicUsize>,
    finished: Arc<AtomicUsize>,
    most_waiting: Arc<AtomicUsize>,
}

impl Iterator for Counted {
    type Item = Claim<'static>;

    fn next(&mut self) -> Option<Self::Item> {
        let amount = self.amounts.next()?;
        let taken = self.taken.fetch_add(1, Ordering::SeqCst) + 1;
        let finished = self.finished.load(Ordering::SeqCst);
        self.most_waiting
            .fetch_max(taken - finished, Ordering::SeqCst);
        Some(travel(1, amount))
    }
}

#[test]
fn bounded_stream() {
    verify(
        "没有申请时应返回空汇总，不发通知",
        checked_stream(std::iter::empty(), |_| panic!("没有申请时不应调用核对函数")),
        (Ok(Summary::default()), Vec::new()),
    );

    verify(
        "只取到一条申请时，也要核对它、记录进度并通知一次",
        checked_stream(std::iter::once(travel(2, 540)), check_claim),
        (
            Ok(Summary {
                passed: 1,
                failed: 0,
            }),
            vec![Summary {
                passed: 1,
                failed: 0,
            }],
        ),
    );

    let gate = Arc::new((Mutex::new(0), Condvar::new()));
    let inside_check = Arc::clone(&gate);
    let met_peer = Arc::new(AtomicUsize::new(0));
    let met_peer_in_worker = Arc::clone(&met_peer);
    let _ = checked_stream([travel(1, 101), travel(1, 102)].into_iter(), move |_| {
        let (arrivals, changed) = &*inside_check;
        let mut arrivals = arrivals.lock().expect("判题锁应正常取得");
        *arrivals += 1;
        changed.notify_all();
        let (arrivals, _) = changed
            .wait_timeout_while(arrivals, WORKER_WAIT, |count| *count < 2)
            .expect("判题锁应正常取得");
        if *arrivals == 2 {
            met_peer_in_worker.fetch_add(1, Ordering::Relaxed);
        }
        Ok(500)
    });
    let met_peer = met_peer.load(Ordering::Relaxed);
    verify_that(
        met_peer == 2,
        "两条线程没有一起核对，请检查取申请的那把锁是不是一直拿到了核对结束",
        "两条核对同时在进行，都等到了对方",
        format_args!("只有 {met_peer} 条等到了对方"),
    );

    const COUNT: u32 = 60;
    let (taken, finished, most_waiting) = <(Arc<_>, Arc<_>, Arc<_>)>::default();
    let claims = Counted {
        amounts: 471..471 + COUNT,
        taken,
        finished: Arc::clone(&finished),
        most_waiting: Arc::clone(&most_waiting),
    };
    let checking = AtomicUsize::new(0);
    let most_checking = Arc::new(AtomicUsize::new(0));
    let most_seen = Arc::clone(&most_checking);
    let (summary, notified) = checked_stream(claims, move |claim| {
        let now = checking.fetch_add(1, Ordering::SeqCst) + 1;
        most_seen.fetch_max(now, Ordering::SeqCst);
        thread::sleep(Duration::from_millis(1));
        let result = check_claim(claim);
        checking.fetch_sub(1, Ordering::SeqCst);
        finished.fetch_add(1, Ordering::SeqCst);
        result
    });
    verify("QUEUE_LIMIT 是题目给的，不用改", QUEUE_LIMIT, 4);
    let most_checking = most_checking.load(Ordering::SeqCst);
    verify_that(
        most_checking <= 2,
        "工作线程多了，请只启动两条",
        "同一时刻最多 2 条在核对",
        format_args!("最多时有 {most_checking} 条同时在核对"),
    );
    // 两条线程手上各一条，队列里 QUEUE_LIMIT 条，取数的线程手上还有一条在等空位。
    let allowed = QUEUE_LIMIT + 3;
    let most_waiting = most_waiting.load(Ordering::SeqCst);
    if most_waiting > allowed {
        panic!(
            "取数比核对快，没核对的申请越积越多，请用 sync_channel(QUEUE_LIMIT) 让取数的一方等一等\n期望：最多 {allowed} 条在排队或核对中\n实际：{most_waiting} 条{}",
            crash_note()
        );
    }
    verify(
        "60 条申请里 30 条在限额内，汇总不对",
        summary,
        Ok(Summary {
            passed: 30,
            failed: 30,
        }),
    );
    let mut totals: Vec<_> = notified.into_iter().map(total).collect();
    totals.sort_unstable();
    verify_that(
        totals.iter().copied().eq(1..=COUNT as usize),
        "每核对完一条，应该通知一次",
        "60 次通知，合计从 1 到 60",
        format_args!("{} 次通知，合计依次是 {totals:?}", totals.len()),
    );

    let (result, _) = checked_stream([travel(1, 120), travel(2, 180)].into_iter(), |claim| {
        if claim.version == 1 {
            resume_unwind(Box::new("模拟工作线程内部异常"));
        }
        Ok(650)
    });
    verify(
        "一条工作线程 panic 后，有申请没核对完，不能当成功返回",
        result,
        Err(BatchError::WorkerPanicked),
    );

    const MANY: u32 = 1000;
    let (taken, finished, most_waiting) = <(Arc<_>, Arc<_>, Arc<_>)>::default();
    let claims = Counted {
        amounts: 0..MANY,
        taken: Arc::clone(&taken),
        finished,
        most_waiting,
    };
    let (result, _) = checked_stream(claims, |_| {
        resume_unwind(Box::new("模拟两条工作线程都发生异常"))
    });
    verify(
        "两条工作线程都 panic 时应返回批次错误",
        result,
        Err(BatchError::WorkerPanicked),
    );
    let taken = taken.load(Ordering::SeqCst);
    if taken >= MANY as usize {
        panic!(
            "工作线程都已退出，却还在取申请，send 返回 Err 时应停下来\n期望：不再取完全部 {MANY} 条\n实际：取了 {taken} 条{}",
            crash_note()
        );
    }
}
