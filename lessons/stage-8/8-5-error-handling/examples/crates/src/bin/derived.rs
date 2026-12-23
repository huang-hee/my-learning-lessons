use std::error::Error;
use std::fs;
use std::io;
use std::num::ParseIntError;
use std::path::PathBuf;

use thiserror::Error;

#[derive(Debug, Error)]
pub enum InputError {
    #[error("请选择差旅制度 travel/expense-policy@v1 或 travel/expense-policy@v2")]
    UnknownPolicy,
    #[error("晚数必须是整数")]
    NightsNumber(#[source] ParseIntError),
    #[error("晚数必须在 1 到 365 之间")]
    NightsRange,
    #[error("金额必须是整数元")]
    AmountNumber(#[source] ParseIntError),
    #[error("金额必须在 0 到 1000000 元之间")]
    AmountRange,
}

#[derive(Debug, Error)]
pub enum PolicyError {
    #[error("无法读取制度文件 {}", path.display())]
    Read { path: PathBuf, source: io::Error },
    #[error("制度文件中的每晚额度必须是整数")]
    RateNumber(#[source] ParseIntError),
    #[error("制度文件中的每晚额度必须在 1 到 100000 元之间")]
    RateRange,
}

#[derive(Debug, Error)]
pub enum CheckError {
    #[error("申请输入无效")]
    Input(#[from] InputError),
    #[error("无法获取制度额度")]
    Policy(#[from] PolicyError),
}

fn parse_nights(text: &str) -> Result<u32, InputError> {
    text.parse::<u32>().map_err(InputError::NightsNumber)
}

fn read_rate(path: PathBuf) -> Result<u32, PolicyError> {
    let text = fs::read_to_string(&path).map_err(|source| PolicyError::Read { path, source })?;
    text.trim().parse::<u32>().map_err(PolicyError::RateNumber)
}

fn check(nights: &str, path: &str) -> Result<u32, CheckError> {
    let nights = parse_nights(nights)?;
    let rate = read_rate(PathBuf::from(path))?;
    Ok(nights * rate)
}

fn main() {
    for (nights, path) in [("两晚", "v2.txt"), ("2", "not-installed/v2.txt")] {
        let Err(error) = check(nights, path) else {
            continue;
        };
        println!("{error}");
        let mut cause = error.source();
        while let Some(inner) = cause {
            println!("  原因：{inner}");
            cause = inner.source();
        }
    }
    println!("{}", InputError::UnknownPolicy);
}
