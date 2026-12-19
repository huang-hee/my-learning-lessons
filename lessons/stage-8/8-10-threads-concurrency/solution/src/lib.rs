use std::{sync::mpsc, thread};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Claim {
    pub library: &'static str,
    pub document: &'static str,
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

pub fn check_claim(claim: &Claim) -> CheckResult {
    let limit = match (claim.library, claim.document, claim.version) {
        ("travel", "expense-policy", 1) => 500,
        ("travel", "expense-policy", 2) => 650,
        ("finance", "expense-policy", 1) => 450,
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

pub fn process<F>(claims: &[Claim], check: F) -> Result<Vec<CheckResult>, BatchError>
where
    F: Fn(&Claim) -> CheckResult + Sync,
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
