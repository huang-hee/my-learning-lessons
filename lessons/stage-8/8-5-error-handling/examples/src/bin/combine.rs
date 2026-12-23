use std::num::ParseIntError;

fn library(policy: &str) -> Option<&str> {
    policy.split_once('/').map(|(library, _)| library)
}

fn version(policy: &str) -> Result<u32, String> {
    let (_, version) = policy
        .split_once("@v")
        .ok_or_else(|| format!("{policy} 没有写版本"))?;
    version
        .parse::<u32>()
        .map_err(|error| format!("版本 {version} 有误：{error}"))
}

fn nightly_limit(version: u32) -> Option<u32> {
    match version {
        1 => Some(500),
        2 => Some(650),
        _ => None,
    }
}

/// 第三个参数可以不写。写了却看不懂，要报告错误。
fn optional_amount(args: &[&str]) -> Result<Option<u32>, ParseIntError> {
    args.get(2).map(|text| text.parse::<u32>()).transpose()
}

fn main() {
    println!("{:?}", library("travel/expense-policy").ok_or("没有写库名"));
    println!("{:?}", library("expense-policy").ok_or("没有写库名"));

    println!("{:?}", version("travel/expense-policy@v2"));
    println!("{:?}", version("travel/expense-policy"));
    println!("{:?}", version("travel/expense-policy@v二"));

    let limit = version("travel/expense-policy@v2")
        .ok()
        .and_then(nightly_limit);
    println!("{limit:?}");
    let fallback = nightly_limit(9).unwrap_or_else(|| {
        println!("没有 v9，改问最新版");
        650
    });
    println!("{fallback}");

    println!("{:?}", optional_amount(&["travel", "2"]));
    println!("{:?}", optional_amount(&["travel", "2", "1100"]));
    println!("{:?}", optional_amount(&["travel", "2", "1100元"]));
}
