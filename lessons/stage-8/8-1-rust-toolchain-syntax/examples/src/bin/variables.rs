fn main() {
    let version = 1;
    println!("制度 v{version}");

    let mut count = 0;
    count += 1;
    count += 1;
    println!("核对了 {count} 次");

    let amount = " 1100 ";
    let amount = amount.trim();
    let amount: u32 = amount.parse().unwrap();
    println!("申请 {} 元，加 100 是 {} 元", amount, amount + 100);
}
