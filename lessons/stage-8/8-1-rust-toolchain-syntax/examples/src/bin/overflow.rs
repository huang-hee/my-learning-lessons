fn main() {
    let text = std::env::args().nth(1).unwrap();
    let nights: u32 = text.parse().unwrap();

    println!("checked_mul：{:?}", nights.checked_mul(650));
    println!("saturating_mul：{}", nights.saturating_mul(650));
    println!("直接乘：{}", nights * 650);
}
