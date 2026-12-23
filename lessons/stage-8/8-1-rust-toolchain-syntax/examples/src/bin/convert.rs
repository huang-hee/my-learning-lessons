fn main() {
    let nights: u32 = 2;
    println!("f64::from：{}", f64::from(nights) * 0.5);
    println!("u64::from：{}", u64::from(nights));

    let amount: u32 = 1_100;
    println!("u8::try_from：{:?}", u8::try_from(amount));
    println!("u8::try_from：{:?}", u8::try_from(nights));
    println!("1100 as u8：{}", amount as u8);
    println!("-1 as u32：{}", -1_i32 as u32);
    println!("2.9 as u32：{}", 2.9_f64 as u32);
}
