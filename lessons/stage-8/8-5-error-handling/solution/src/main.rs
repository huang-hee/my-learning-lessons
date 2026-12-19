use lesson_8_5_error_handling::{CheckError, check};
use std::error::Error;
use std::path::Path;
use std::process::ExitCode;

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    match args.as_slice() {
        [] => {
            demo();
            ExitCode::SUCCESS
        }
        [policy, nights, amount] => report(Path::new("policies"), policy, nights, amount),
        [policy, nights, amount, root] => report(Path::new(root), policy, nights, amount),
        _ => {
            eprintln!("用法：制度 晚数 金额 [制度目录]");
            ExitCode::from(2)
        }
    }
}

fn demo() {
    let root = Path::new("policies");
    println!("第 1 幕　同一笔申请按两个版本核对");
    report(root, "travel/expense-policy@v1", "2", "1100");
    report(root, "travel/expense-policy@v2", "2", "1100");

    println!("第 2 幕　申请人可以纠正的错误");
    report(root, "travel/expense-policy@v2", "两晚", "1100");

    println!("第 3 幕　制度文件缺失，无法核对");
    report(
        &root.join("not-installed"),
        "travel/expense-policy@v2",
        "2",
        "1100",
    );
}

fn report(root: &Path, policy: &str, nights: &str, amount: &str) -> ExitCode {
    match check(root, policy, nights, amount) {
        Ok(outcome) => {
            let verdict = if outcome.eligible {
                "可报销"
            } else {
                "超出上限"
            };
            println!("制度={policy} 上限={} 结果={verdict}", outcome.limit);
            ExitCode::SUCCESS
        }
        Err(CheckError::Input(error)) => {
            eprintln!("输入错误：{error}");
            ExitCode::from(2)
        }
        Err(CheckError::Policy(error)) => {
            eprintln!("系统错误：{error}");
            if let Some(cause) = error.source() {
                eprintln!("原因：{cause}");
            }
            ExitCode::from(1)
        }
    }
}
