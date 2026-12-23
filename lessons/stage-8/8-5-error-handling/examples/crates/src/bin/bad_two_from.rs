use std::num::ParseIntError;

use thiserror::Error;

#[derive(Debug, Error)]
pub enum InputError {
    #[error("晚数必须是整数")]
    NightsNumber(#[from] ParseIntError),
    #[error("金额必须是整数元")]
    AmountNumber(#[from] ParseIntError),
}

fn main() {
    println!("{}", InputError::from("两晚".parse::<u32>().unwrap_err()));
}
