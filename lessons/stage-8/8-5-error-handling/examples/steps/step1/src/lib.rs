mod errors;

pub use errors::{CheckError, InputError, PolicyError};
use std::path::Path;

#[derive(Debug, PartialEq, Eq)]
pub struct CheckOutcome {
    pub limit: u32,
    pub eligible: bool,
}

pub fn parse_nights(text: &str) -> Result<u32, InputError> {
    let nights = text.parse::<u32>().map_err(InputError::NightsNumber)?;
    if !(1..=365).contains(&nights) {
        return Err(InputError::NightsRange);
    }
    Ok(nights)
}

pub fn parse_amount(text: &str) -> Result<u32, InputError> {
    let amount = text.parse::<u32>().map_err(InputError::AmountNumber)?;
    if amount > 1_000_000 {
        return Err(InputError::AmountRange);
    }
    Ok(amount)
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
