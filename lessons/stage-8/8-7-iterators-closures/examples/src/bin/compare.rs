fn main() {
    let limits = vec![500, 650];
    println!("{}", limits.iter().filter(|limit| **limit > 600).count());
    println!("{}", limits.iter().filter(|&&limit| limit > 600).count());
    let copied: Vec<i32> = limits
        .iter()
        .copied()
        .filter(|limit| *limit > 600)
        .collect();
    println!("{copied:?}，原来的还在：{limits:?}");
}
