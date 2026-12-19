mod errors;

pub use errors::{CheckError, InputError, PolicyError};
use std::fs;
use std::path::{Path, PathBuf};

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
    root: &Path,
    policy: &str,
    nights: &str,
    amount: &str,
) -> Result<CheckOutcome, CheckError> {
    let filename = match policy {
        "travel/expense-policy@v1" => "v1.txt",
        "travel/expense-policy@v2" => "v2.txt",
        _ => return Err(InputError::UnknownPolicy.into()),
    };
    let nights = parse_nights(nights)?;
    let amount = parse_amount(amount)?;
    let path = root.join("travel/expense-policy").join(filename);
    let rate = read_rate(path)?;
    let limit = nights * rate;
    Ok(CheckOutcome {
        limit,
        eligible: amount <= limit,
    })
}

fn read_rate(path: PathBuf) -> Result<u32, PolicyError> {
    let text = fs::read_to_string(&path).map_err(|source| PolicyError::Read { path, source })?;
    let rate = text
        .trim()
        .parse::<u32>()
        .map_err(PolicyError::RateNumber)?;
    if !(1..=100_000).contains(&rate) {
        return Err(PolicyError::RateRange);
    }
    Ok(rate)
}
