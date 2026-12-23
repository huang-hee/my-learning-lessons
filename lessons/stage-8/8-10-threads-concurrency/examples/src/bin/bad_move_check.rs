use std::thread;

fn count_ok<F>(claims: &[u32], check: F) -> usize
where
    F: Fn(u32) -> bool + Sync,
{
    thread::scope(|scope| {
        let worker = scope.spawn(move || claims.iter().filter(|c| check(**c)).count());
        worker.join().expect("没有 panic")
    })
}

fn main() {
    println!("{}", count_ok(&[480, 540], |amount| amount <= 500));
}
