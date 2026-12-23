fn main() {
    let nights: u32 = 2;
    let balance: i32 = -300;
    let ratio: f64 = 0.75;
    let approved: bool = nights > 0;
    let grade: char = '甲';
    println!("{nights} {balance} {ratio} {approved} {grade}");

    println!("5 / 2 = {}，5.0 / 2.0 = {}", 5 / 2, 5.0 / 2.0);
    println!("-7 / 2 = {}，-7 % 2 = {}", -7 / 2, -7 % 2);
    println!("0.1 + 0.2 = {}", 0.1 + 0.2);
    println!("u8 最大 {}，u32 最大 {}", u8::MAX, u32::MAX);
    println!("u64 最大 {}，usize 最大 {}", u64::MAX, usize::MAX);
}
