// 四种未定义行为，能编译。不要直接运行，留给 Miri 检查。
fn dangling() -> u32 {
    let address = {
        let limit = Box::new(650);
        &raw const *limit
    };
    // 错：Box 已经在上面的花括号结束时释放了。
    unsafe { *address }
}

fn out_of_bounds() -> u32 {
    let limits = vec![500, 650];
    // 错：只有下标 0 和 1。
    unsafe { *limits.as_ptr().add(2) }
}

fn misaligned() -> u32 {
    let bytes = [0_u8; 8];
    // 错：u32 的地址要是 4 的倍数，挪一个字节就不是了。
    unsafe { *bytes.as_ptr().add(1).cast::<u32>() }
}

fn two_writers() -> u32 {
    let mut limit = 650;
    let old = &raw mut limit;
    let editor = &mut limit;
    // 错：editor 还要用，它应该独占 limit。
    unsafe { *old = 900 };
    *editor += 1;
    limit
}

fn main() {
    match std::env::args().nth(1).as_deref() {
        Some("dangling") => println!("{}", dangling()),
        Some("bounds") => println!("{}", out_of_bounds()),
        Some("align") => println!("{}", misaligned()),
        Some("alias") => println!("{}", two_writers()),
        _ => println!("可选：dangling bounds align alias"),
    }
}
