fn main() {
    let limits = vec![500, 650];
    let high = limits.iter().filter(|limit| limit > 600).count();
    println!("{high}");
}
