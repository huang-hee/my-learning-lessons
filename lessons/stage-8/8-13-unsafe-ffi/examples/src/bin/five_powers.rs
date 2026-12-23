static mut CALLS: u32 = 0;

/// # Safety
/// address 要指向一个活着的 u32。
unsafe fn read_twice(address: *const u32) -> u32 {
    // SAFETY: 由调用方保证。
    unsafe { *address + *address }
}

// 两种解释共用同一块内存。
union Bits {
    number: f32,
    raw: u32,
}

struct Slot(*mut u32);
// SAFETY: 指针指向 main 里的变量，移到线程里后主线程不再用它，线程结束前变量一直在。
unsafe impl Send for Slot {}

fn main() {
    let limit = 650;
    let address = &raw const limit;
    // SAFETY: limit 活到 main 结束。
    println!("解引用裸指针：{}", unsafe { *address });
    // SAFETY: 同上。
    println!("调用 unsafe 函数：{}", unsafe { read_twice(address) });
    // SAFETY: 只有这一条线程碰它。
    unsafe { CALLS += 1 };
    println!("读写可变静态变量：{}", unsafe { CALLS });
    let bits = Bits { number: 1.0 };
    // SAFETY: 32 位的浮点数也是合法的 u32。
    println!("读联合体的字段：{:#x}", unsafe { bits.raw });

    let mut total = 0;
    let slot = Slot(&raw mut total);
    std::thread::scope(|scope| {
        scope.spawn(move || {
            let slot = slot;
            // SAFETY: 见上面 Send 的说明。
            unsafe { *slot.0 = 900 };
        });
    });
    println!("实现 unsafe trait：{total}");
}
