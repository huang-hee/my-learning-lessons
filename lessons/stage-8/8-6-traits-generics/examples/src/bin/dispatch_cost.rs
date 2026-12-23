use std::hint::black_box;
use std::time::Instant;

trait Store {
    fn limit(&self, version: u64) -> u64;
    fn text(&self, version: u64) -> String;
}

struct Memory {
    base: u64,
}

impl Store for Memory {
    fn limit(&self, version: u64) -> u64 {
        self.base ^ version
    }

    fn text(&self, version: u64) -> String {
        format!("差旅制度 v{version}：每晚 {} 元", self.base)
    }
}

fn limits_static<S: Store>(store: &S, rounds: u64) -> u64 {
    let mut total = 0u64;
    for version in 0..rounds {
        total = total.wrapping_add(store.limit(version));
    }
    total
}

fn limits_dynamic(store: &dyn Store, rounds: u64) -> u64 {
    let mut total = 0u64;
    for version in 0..rounds {
        total = total.wrapping_add(store.limit(version));
    }
    total
}

fn texts_static<S: Store>(store: &S, rounds: u64) -> u64 {
    let mut total = 0;
    for version in 0..rounds {
        total += store.text(version).len() as u64;
    }
    total
}

fn texts_dynamic(store: &dyn Store, rounds: u64) -> u64 {
    let mut total = 0;
    for version in 0..rounds {
        total += store.text(version).len() as u64;
    }
    total
}

/// 跑 5 遍取最快的一遍，换算成每次调用的纳秒数。
fn measure(label: &str, rounds: u64, run: impl Fn(u64) -> u64) {
    let mut best = f64::MAX;
    for _ in 0..5 {
        let start = Instant::now();
        black_box(run(rounds));
        best = best.min(start.elapsed().as_secs_f64());
    }
    println!("{label} {:.2} 纳秒", best * 1e9 / rounds as f64);
}

fn main() {
    let memory = black_box(Memory { base: 650 });
    // black_box 让编译器看不出里面是什么类型，和运行时才选定后端一样
    let object: &dyn Store = black_box(&memory);

    println!("方法只算一次异或");
    measure("  泛型", 200_000_000, |n| limits_static(&memory, n));
    measure("  dyn ", 200_000_000, |n| limits_dynamic(object, n));
    println!("方法拼一段文本");
    measure("  泛型", 2_000_000, |n| texts_static(&memory, n));
    measure("  dyn ", 2_000_000, |n| texts_dynamic(object, n));
}
