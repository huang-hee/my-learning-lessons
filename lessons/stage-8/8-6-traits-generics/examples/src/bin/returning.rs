use std::fmt::Display;

fn versions(last: u32) -> impl Iterator<Item = u32> {
    1..=last
}

fn limit_text(version: u32) -> Box<dyn Display> {
    match version {
        1 => Box::new(500),
        2 => Box::new("650（需审批）"),
        _ => Box::new(String::from("未知")),
    }
}

fn main() {
    for version in versions(3) {
        println!("v{version}：{}", limit_text(version));
    }
}
