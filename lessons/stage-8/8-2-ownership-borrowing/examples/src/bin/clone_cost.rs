use std::time::Instant;

fn main() {
    let report = "差旅".repeat(20_000_000);
    println!("文本有 {} MB", report.len() / 1_000_000);

    let start = Instant::now();
    let copy = report.clone();
    println!("clone 用了 {:?}", start.elapsed());

    let start = Instant::now();
    let moved = report;
    println!("移动用了 {:?}", start.elapsed());
    println!("{}", copy.len() == moved.len());
}
