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

pub fn check_claim(_claim: &Claim) -> CheckResult {
    Err(CheckError::UnknownPolicy)
}

pub fn process<F>(claims: &[Claim], check: F) -> Result<Vec<CheckResult>, BatchError>
where
    F: Fn(&Claim) -> CheckResult + Sync,
{
    Ok(claims.iter().take(1).map(check).collect())
}
