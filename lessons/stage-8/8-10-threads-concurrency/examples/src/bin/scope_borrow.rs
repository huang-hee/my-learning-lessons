use std::thread;

fn main() {
    let claims = vec![480, 540, 610, 300];
    let (left, right) = claims.split_at(2);
    let over = |part: &[u32]| part.iter().filter(|amount| **amount > 500).count();

    let total = thread::scope(|scope| {
        let first = scope.spawn(|| over(left));
        let second = scope.spawn(|| over(right));
        first.join().expect("没有 panic") + second.join().expect("没有 panic")
    });
    println!("{claims:?} 里 {total} 条超额");
}
