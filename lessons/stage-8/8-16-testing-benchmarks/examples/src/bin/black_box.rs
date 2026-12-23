use std::{hint::black_box, time::Instant};

fn sum_to(n: u64) -> u64 {
    (1..=n).fold(0, |total, i| total ^ i.wrapping_mul(i))
}

fn millis(work: impl Fn()) -> f64 {
    let start = Instant::now();
    work();
    start.elapsed().as_secs_f64() * 1e3
}

fn main() {
    const N: u64 = 100_000_000;
    println!(
        "结果没人用         {:.1} 毫秒",
        millis(|| {
            sum_to(N);
        })
    );
    println!(
        "black_box 接住结果 {:.1} 毫秒",
        millis(|| {
            black_box(sum_to(black_box(N)));
        })
    );
}
