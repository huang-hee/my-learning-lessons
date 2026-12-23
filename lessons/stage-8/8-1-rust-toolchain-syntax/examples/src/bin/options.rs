fn nightly_limit(version: &str) -> Option<u32> {
    match version {
        "v1" => Some(500),
        "v2" => Some(650),
        _ => None,
    }
}

fn two_nights(version: &str) -> Option<u32> {
    let limit = nightly_limit(version)?;
    Some(limit * 2)
}

fn main() {
    match nightly_limit("v2") {
        Some(limit) => println!("v2 每晚 {limit}"),
        None => println!("没有这个版本"),
    }

    if let Some(limit) = nightly_limit("v1") {
        println!("v1 每晚 {limit}");
    }

    println!("v9：{:?}", nightly_limit("v9"));
    println!("v9 按 0 算：{}", nightly_limit("v9").unwrap_or(0));
    println!("两晚：{:?} {:?}", two_nights("v2"), two_nights("v9"));

    println!("{:?}", "1100".parse::<u32>().ok());
    println!("{:?}", "1100元".parse::<u32>().ok());
}
