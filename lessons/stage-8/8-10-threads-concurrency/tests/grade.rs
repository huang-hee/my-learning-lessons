use lesson_8_10_threads_concurrency::{
    BatchError, CheckError, CheckResult, Claim, check_claim, process,
};
use std::{
    cell::RefCell,
    collections::HashSet,
    fmt::Debug,
    panic::{AssertUnwindSafe, catch_unwind, resume_unwind},
    sync::{
        Arc, Condvar, Mutex,
        atomic::{AtomicBool, AtomicUsize, Ordering},
        mpsc,
    },
    thread,
    time::Duration,
};

const WORKER_WAIT: Duration = Duration::from_secs(2);
const BATCH_WAIT: Duration = Duration::from_secs(3);

struct SignalOnDrop(mpsc::Sender<()>);

impl Drop for SignalOnDrop {
    fn drop(&mut self) {
        let _ = self.0.send(());
    }
}

thread_local! {
    static SIGNAL_ON_WORKER_EXIT: RefCell<Option<SignalOnDrop>> = const { RefCell::new(None) };
}

fn travel(version: u32, nightly_yuan: u32) -> Claim {
    Claim {
        library: "travel",
        document: "expense-policy",
        version,
        nightly_yuan,
    }
}

fn verify<T: Debug + PartialEq>(message: &str, actual: T, expected: T) {
    if actual != expected {
        panic!("{message}\n期望：{expected:?}\n实际：{actual:?}");
    }
}

fn checked_process<F>(claims: Vec<Claim>, check: F) -> Result<Vec<CheckResult>, BatchError>
where
    F: Fn(&Claim) -> CheckResult + Send + Sync + 'static,
{
    let (sender, receiver) = mpsc::channel();
    let driver = thread::spawn(move || {
        let result = catch_unwind(AssertUnwindSafe(|| process(&claims, check)));
        let _ = sender.send(result);
    });

    // 等待上限只用于结束卡住的实现。成功由核对结果和同步事件决定。
    match receiver.recv_timeout(BATCH_WAIT) {
        Ok(result) => {
            driver.join().expect("判题线程应正常退出");
            result.unwrap_or_else(|_| {
                panic!("批量核对向调用方抛出了 panic，请检查 join 的 Err 并继续等待其他工作线程\n期望：用 Result 返回成功或批次错误\n实际：调用未正常返回")
            })
        }
        Err(_) => {
            panic!("批量核对一直未返回\n期望：发送端关闭后结束接收并等待线程\n实际：判题等待超时")
        }
    }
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
    let finance = Claim {
        library: "finance",
        ..travel(1, 450)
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
            check_claim(&travel(99, 450)),
        ],
        [
            Ok(450),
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
    verify(
        "两条核对需要分别在不同工作线程执行",
        ids.len() == 2 && ids[0] != ids[1],
        true,
    );
    verify(
        "至少一条核对等待同伴超时，请先启动两条工作线程，再等待它们结束",
        met_peer.load(Ordering::Relaxed),
        2,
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
    verify(
        "批次在另一条核对结束之前就返回了",
        peer_finished.load(Ordering::Acquire),
        true,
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
