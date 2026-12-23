fn check_twice(check: impl Fn(u32) -> bool) {
    println!("{} {}", check(680), check(500));
}

fn main() {
    let mut over = 0;
    check_twice(|amount| {
        over += 1;
        amount > 650
    });
    println!("{over}");
}
