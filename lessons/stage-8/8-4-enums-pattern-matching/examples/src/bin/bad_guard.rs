fn grade(limit: Option<u32>) -> &'static str {
    match limit {
        None => "没有上限",
        Some(limit) if limit <= 500 => "普通",
        Some(limit) if limit > 500 => "偏高",
    }
}

fn main() {
    println!("{}", grade(Some(650)));
}
