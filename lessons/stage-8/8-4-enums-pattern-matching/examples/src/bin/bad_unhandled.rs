fn limit_of(version: u32) -> Option<u32> {
    match version {
        1 => Some(500),
        2 => Some(650),
        _ => None,
    }
}

fn main() {
    let limit: u32 = limit_of(9);
    println!("每晚 {limit}");
}
