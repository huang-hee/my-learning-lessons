use std::{hint::black_box, time::Instant};

/// 把每晚的限额加起来，两种写法结果一样。
fn sum_by_index(limits: &[u32]) -> u64 {
    let mut total = 0;
    let mut i = 0;
    while i < limits.len() {
        total += u64::from(limits[i]);
        i += 1;
    }
    total
}

fn sum_by_iter(limits: &[u32]) -> u64 {
    limits.iter().map(|&limit| u64::from(limit)).sum()
}

fn millis(limits: &[u32], sum: fn(&[u32]) -> u64) -> f64 {
    let mut best = f64::INFINITY;
    for _ in 0..5 {
        let start = Instant::now();
        black_box(sum(black_box(limits)));
        best = best.min(start.elapsed().as_secs_f64() * 1e3);
    }
    best
}

fn nights_left(booked: u32, limit: u32) -> u32 {
    debug_assert!(booked <= limit, "已订 {booked} 晚，超过了上限 {limit}");
    limit.wrapping_sub(booked)
}

fn main() {
    println!("debug_assertions：{}", cfg!(debug_assertions));
    let limits: Vec<u32> = (0..10_000_000).map(|n| 500 + n % 150).collect();
    println!("下标循环 {:.1} 毫秒", millis(&limits, sum_by_index));
    println!("迭代器   {:.1} 毫秒", millis(&limits, sum_by_iter));
    println!("还能订 {} 晚", nights_left(black_box(5), 3));
}
