fn nightly_limit(version: u32) -> u32 {
    let limits = [500, 650];
    limits[version as usize - 1]
}

fn check(version: u32, nights: u32) -> u32 {
    nightly_limit(version) * nights
}

fn main() {
    println!("v2 两晚：{}", check(2, 2));
    println!("v3 两晚：{}", check(3, 2));
}
