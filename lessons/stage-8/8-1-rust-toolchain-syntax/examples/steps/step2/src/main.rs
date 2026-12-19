use expense_check::{nightly_limit, total_limit};
use std::process::ExitCode;

fn main() -> ExitCode {
    let args = read_args();
    if args.len() != 4 {
        eprintln!("用法：expense-check <库> <版本> <晚数> <申请金额>");
        return ExitCode::from(2);
    }

    let library = args[0].as_str();
    let version = args[1].as_str();
    let nights = read_number(&args[2]);
    let amount = read_number(&args[3]);

    let per_night = nightly_limit(version);
    let limit = total_limit(per_night, nights);

    let within_limit: bool = amount <= limit;
    let decision = if within_limit {
        "可报销"
    } else {
        "超出上限"
    };

    println!("制度={library}/expense-policy@{version}");
    println!("每晚={per_night} 晚数={nights} 上限={limit} 申请={amount}");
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

fn read_number(text: &str) -> u32 {
    text.parse().unwrap_or(u32::MAX)
}
