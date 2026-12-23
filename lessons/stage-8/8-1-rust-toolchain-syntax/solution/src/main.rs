use expense_check::{Claim, nightly_limit};
use std::process::ExitCode;

fn main() -> ExitCode {
    let args = read_args();
    if args.len() != 4 {
        eprintln!("用法：expense-check <库> <版本> <晚数> <申请金额>");
        return ExitCode::from(2);
    }

    let library = args[0].as_str();
    let version = args[1].as_str();

    let per_night = match nightly_limit(library, version) {
        Some(limit) => limit,
        None => {
            eprintln!("未知制度：{library}/expense-policy@{version}");
            return ExitCode::from(2);
        }
    };
    let nights = match read_in_range(&args[2], 1, 365) {
        Some(value) => value,
        None => {
            eprintln!("晚数必须是 1 到 365 的整数");
            return ExitCode::from(2);
        }
    };
    let amount = match read_in_range(&args[3], 0, 1_000_000) {
        Some(value) => value,
        None => {
            eprintln!("申请金额必须是 0 到 1000000 的整数");
            return ExitCode::from(2);
        }
    };

    let claim = Claim { nights, amount };
    let limit = claim.total_limit(per_night);
    let decision = if claim.is_within(limit) {
        "可报销"
    } else {
        "超出上限"
    };

    println!("制度={library}/expense-policy@{version}");
    println!(
        "每晚={per_night} 晚数={} 上限={limit} 申请={}",
        claim.nights, claim.amount
    );
    println!("结果={decision}");
    ExitCode::SUCCESS
}

fn read_args() -> Vec<String> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if args.is_empty() {
        eprintln!("演示参数：travel v2 2 1200");
        return vec!["travel".into(), "v2".into(), "2".into(), "1200".into()];
    }
    args
}

fn read_number(text: &str) -> Option<u32> {
    text.parse().ok()
}

fn read_in_range(text: &str, min: u32, max: u32) -> Option<u32> {
    let value = read_number(text)?;
    if (min..=max).contains(&value) {
        Some(value)
    } else {
        None
    }
}
