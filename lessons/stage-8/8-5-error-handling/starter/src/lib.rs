mod errors;

pub use errors::{CheckError, InputError, PolicyError};
use std::path::Path;

#[derive(Debug, PartialEq, Eq)]
pub struct CheckOutcome {
    pub limit: u32,
    pub eligible: bool,
}

pub fn parse_nights(_text: &str) -> Result<u32, InputError> {
    Err(InputError::NightsRange)
}

pub fn parse_amount(_text: &str) -> Result<u32, InputError> {
    Err(InputError::AmountRange)
}

pub fn check(
    _root: &Path,
    _policy: &str,
    _nights: &str,
    _amount: &str,
) -> Result<CheckOutcome, CheckError> {
    Ok(CheckOutcome {
        limit: 0,
        eligible: false,
    })
}
