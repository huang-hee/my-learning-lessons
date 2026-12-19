use policy_log_stats::{matching_amounts, parse_warning, summarize};

const SCOPE: &str = "travel/expense-policy@2";
const SAMPLE: [&str; 7] = [
    "INFO travel/expense-policy@2 600",
    "WARN travel/expense-policy@1 550",
    "WARN finance/expense-policy@2 900",
    "WARN travel/expense-policy@2 680",
    "WARN travel/expense-policy@2 unknown",
    "WARN travel/expense-policy@2 720",
    "WARN travel/expense-policy@2 810",
];

fn main() {
    println!("第一幕 · 分解一条告警");
    if let Some(warning) = parse_warning(SAMPLE[3]) {
        println!("{}，{} 元", warning.scope, warning.amount);
    } else {
        println!("未解析出告警");
    }

    println!("第二幕 · 只统计前两条匹配告警");
    let mut read = 0;
    let lines = SAMPLE.into_iter().inspect(|line| {
        read += 1;
        println!("读第 {read} 行：{line}");
    });
    let amounts = matching_amounts(lines, SCOPE.to_owned());
    println!("管道已建好，开始统计");
    let stats = summarize(amounts, 2);
    println!("匹配 {} 条，共 {} 元", stats.count, stats.total);
    println!("共读 {read} 行");
}
