fn is_latest(version: u32, latest: u32) -> bool {
    match version {
        latest => true,
        _ => false,
    }
}

fn main() {
    println!("v1 是最新版吗：{}", is_latest(1, 2));
}
