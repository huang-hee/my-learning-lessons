use std::hint::black_box;
use std::time::Instant;

fn by_hand(amounts: &[u32]) -> u64 {
    let mut total = 0;
    let mut index = 0;
    while index < amounts.len() {
        if amounts[index] > 650 {
            total += u64::from(amounts[index] - 650);
        }
        index += 1;
    }
    total
}

fn chain(amounts: &[u32]) -> u64 {
    amounts
        .iter()
        .filter(|amount| **amount > 650)
        .map(|amount| u64::from(amount - 650))
        .sum()
}

/// 从头读还是从尾读，运行时才知道，两种迭代器只能装箱。
fn in_order(amounts: &[u32], newest_first: bool) -> Box<dyn Iterator<Item = &u32> + '_> {
    if newest_first {
        Box::new(amounts.iter().rev())
    } else {
        Box::new(amounts.iter())
    }
}

fn boxed(amounts: &[u32]) -> u64 {
    in_order(amounts, black_box(false))
        .filter(|amount| **amount > 650)
        .map(|amount| u64::from(amount - 650))
        .sum()
}

fn collected(amounts: &[u32]) -> u64 {
    let over: Vec<u32> = amounts
        .iter()
        .copied()
        .filter(|amount| *amount > 650)
        .collect();
    let extra: Vec<u64> = over.iter().map(|amount| u64::from(amount - 650)).collect();
    extra.iter().sum()
}

/// 跑 21 次，取中间那次的用时。
fn median(run: fn(&[u32]) -> u64, amounts: &[u32]) -> f64 {
    let mut times: Vec<f64> = (0..21)
        .map(|_| {
            let start = Instant::now();
            black_box(run(black_box(amounts)));
            start.elapsed().as_secs_f64() * 1000.0
        })
        .collect();
    times.sort_by(f64::total_cmp);
    times[10]
}

fn main() {
    let amounts: Vec<u32> = (0..1_000_000_u32)
        .map(|index| index.wrapping_mul(2_654_435_761) % 1000)
        .collect();
    assert_eq!(by_hand(&amounts), chain(&amounts));
    assert_eq!(by_hand(&amounts), boxed(&amounts));
    assert_eq!(by_hand(&amounts), collected(&amounts));

    println!("下标循环   {:.2} 毫秒", median(by_hand, &amounts));
    println!("迭代器链   {:.2} 毫秒", median(chain, &amounts));
    println!("装进 dyn   {:.2} 毫秒", median(boxed, &amounts));
    println!("多余收集   {:.2} 毫秒", median(collected, &amounts));
}
