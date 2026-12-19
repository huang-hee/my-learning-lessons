// #region bench_time
use policy_lookup::{Catalog, Key, Lookup, TRAVEL_V1, find_linear, workload};
use std::hint::black_box;
use std::time::Instant;

const ROUNDS: usize = 7;
const REPEATS: usize = 200;

fn time_queries(keys: &[Key<'static>], lookup: impl Fn(Key<'static>) -> Lookup) -> f64 {
    let start = Instant::now();
    for _ in 0..REPEATS {
        for &key in keys {
            black_box(lookup(black_box(key)));
        }
    }
    start.elapsed().as_secs_f64() * 1e9 / (keys.len() * REPEATS) as f64
}

fn show(label: &str, times: &mut [f64]) {
    times.sort_by(f64::total_cmp);
    println!(
        "{label} [最小/中位/最大] {:.1} / {:.1} / {:.1} ns/查询",
        times[0],
        times[times.len() / 2],
        times[times.len() - 1]
    );
}
// #endregion bench_time

// #region bench_input
fn compare(size: u16) {
    let rules = workload(size);
    let keys: Vec<_> = (0..64)
        .map(|i| Key {
            version: if i % 4 == 0 { 0 } else { 1 + i % size.min(32) },
            ..TRAVEL_V1
        })
        .collect();
    let start = Instant::now();
    let catalog = Catalog::new(black_box(&rules));
    let build_us = start.elapsed().as_secs_f64() * 1e6;
    let linear = |key: Key<'static>| find_linear(black_box(&rules), key);
    let indexed = |key: Key<'static>| black_box(&catalog).find(key);

    for &key in &keys {
        assert_eq!(linear(key).limit, indexed(key).limit, "查询 {key:?}");
    }
    compare_times(size, build_us, &keys, linear, indexed);
}
// #endregion bench_input

// #region bench_rounds
fn compare_times(
    size: u16,
    build_us: f64,
    keys: &[Key<'static>],
    linear: impl Fn(Key<'static>) -> Lookup,
    indexed: impl Fn(Key<'static>) -> Lookup,
) {
    time_queries(keys, &linear);
    time_queries(keys, &indexed);
    let mut before = [0.0; ROUNDS];
    let mut after = [0.0; ROUNDS];
    for round in 0..ROUNDS {
        if round % 2 == 0 {
            before[round] = time_queries(keys, &linear);
            after[round] = time_queries(keys, &indexed);
        } else {
            after[round] = time_queries(keys, &indexed);
            before[round] = time_queries(keys, &linear);
        }
    }
    println!("制度 {size} 条，建索引一次 {build_us:.1} µs");
    show("线性查找", &mut before);
    show("索引查找", &mut after);
}

fn main() {
    for size in [1, 4096] {
        compare(size);
    }
}
// #endregion bench_rounds
