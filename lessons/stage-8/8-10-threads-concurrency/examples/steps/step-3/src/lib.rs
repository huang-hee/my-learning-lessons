use std::{sync::mpsc, thread};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Claim<'a> {
    pub library: &'a str,
    pub document: &'a str,
    pub version: u32,
    pub nightly_yuan: u32,
}

#[derive(Debug, PartialEq, Eq)]
pub enum CheckError {
    UnknownPolicy,
    OverLimit { claimed: u32, limit: u32 },
}

pub type CheckResult = Result<u32, CheckError>;

#[derive(Debug, PartialEq, Eq)]
pub enum BatchError {
    WorkerPanicked,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Summary {
    pub passed: usize,
    pub failed: usize,
}

pub fn check_claim(claim: &Claim<'_>) -> CheckResult {
    let limit = match (claim.library, claim.document, claim.version) {
        ("travel", "expense-policy", 1) => 500,
        ("travel", "expense-policy", 2) => 650,
        ("finance", "expense-policy", 1) => 420,
        _ => return Err(CheckError::UnknownPolicy),
    };

    if claim.nightly_yuan > limit {
        return Err(CheckError::OverLimit {
            claimed: claim.nightly_yuan,
            limit,
        });
    }

    Ok(limit)
}

pub fn process<F>(claims: &[Claim<'_>], check: F) -> Result<Vec<CheckResult>, BatchError>
where
    F: Fn(&Claim<'_>) -> CheckResult + Sync,
{
    let check = &check;
    let (sender, receiver) = mpsc::channel();

    thread::scope(move |scope| {
        let mut workers = Vec::new();
        for worker in 0..claims.len().min(2) {
            let sender = sender.clone();
            workers.push(scope.spawn(move || {
                for (index, claim) in claims.iter().enumerate().skip(worker).step_by(2) {
                    if sender.send((index, check(claim))).is_err() {
                        break;
                    }
                }
            }));
        }
        drop(sender);
        let mut received: Vec<_> = receiver.into_iter().collect();

        let mut worker_panicked = false;
        for worker in workers {
            if worker.join().is_err() {
                worker_panicked = true;
            }
        }
        if worker_panicked {
            return Err(BatchError::WorkerPanicked);
        }

        received.sort_by_key(|(index, _)| *index);
        Ok(received.into_iter().map(|(_, result)| result).collect())
    })
}

#[derive(Debug, Default)]
pub struct Progress {}

// 进度要同时借给几条线程。不满足 Sync 时，编译就停在这里。
const fn shared_between_threads<T: Sync>() {}
const _: () = shared_between_threads::<Progress>();

impl Progress {
    pub fn snapshot(&self) -> Summary {
        Summary::default()
    }

    pub fn record(&self, _result: &CheckResult, _notify: impl Fn(Summary)) {}
}

pub const QUEUE_LIMIT: usize = 4;

pub fn process_stream<'a, I, F, N>(
    _claims: I,
    progress: &Progress,
    _check: F,
    _notify: N,
) -> Result<Summary, BatchError>
where
    I: Iterator<Item = Claim<'a>>,
    F: Fn(&Claim<'_>) -> CheckResult + Sync,
    N: Fn(Summary) + Sync,
{
    Ok(progress.snapshot())
}
