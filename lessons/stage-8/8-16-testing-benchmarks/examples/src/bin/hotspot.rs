use std::{
    fmt::Write,
    process,
    time::{Duration, Instant},
};

use policy_lookup::{Catalog, Key, Lookup, Rule, TRAVEL_V1, find_linear, workload};

// 三个步骤都标了 inline(never)，优化后仍各是一个函数，采样结果里才看得见名字。

#[inline(never)]
fn parse_claim(line: &str) -> Option<(u16, u32)> {
    let (version, amount) = line.split_once(',')?;
    Some((version.parse().ok()?, amount.parse().ok()?))
}

#[inline(never)]
fn look_up(rules: &[Rule<'static>], catalog: Option<&Catalog<'static>>, version: u16) -> Lookup {
    let key = Key {
        version,
        ..TRAVEL_V1
    };
    match catalog {
        Some(catalog) => catalog.find(key),
        None => find_linear(rules, key),
    }
}

#[inline(never)]
fn write_line(report: &mut String, version: u16, amount: u32, limit: Option<u32>) {
    let result = match limit {
        Some(limit) if amount <= limit => "可报销",
        Some(_) => "超出上限",
        None => "没有这版制度",
    };
    let _ = writeln!(report, "v{version} 申请 {amount} 元：{result}");
}

/// 核对一批报销单，写出一份报告。
fn review(claims: &str, rules: &[Rule<'static>], catalog: Option<&Catalog<'static>>) -> String {
    let mut report = String::new();
    for (version, amount) in claims.lines().filter_map(parse_claim) {
        let limit = look_up(rules, catalog, version).limit;
        write_line(&mut report, version, amount, limit);
    }
    report
}

fn main() {
    let indexed = std::env::args().nth(1).as_deref() == Some("indexed");
    let seconds = std::env::args().nth(2).and_then(|text| text.parse().ok());
    let rules = workload(4096);
    let catalog = indexed.then(|| Catalog::new(&rules));
    let claims: String = (0..1000_u32)
        .map(|n| format!("{},{}\n", n * 7 % 4096 + 1, 500 + n))
        .collect();

    println!("进程号 {}", process::id());
    let start = Instant::now();
    let deadline = start + Duration::from_secs(seconds.unwrap_or(10));
    let mut batches = 0_u32;
    let mut bytes = 0;
    while Instant::now() < deadline {
        bytes = review(&claims, &rules, catalog.as_ref()).len();
        batches += 1;
    }
    let each = start.elapsed().as_secs_f64() * 1e6 / f64::from(batches);
    println!("每批 1000 张报销单 {each:.0} 微秒，报告 {bytes} 字节");
}
