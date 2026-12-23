use std::ptr::{null, null_mut};

fn main() {
    let mut limits = [500, 650, 900];

    // 三种来源：对变量取地址，引用转过来，空指针。都不用 unsafe。
    let second = &raw const limits[1];
    let start = limits.as_mut_ptr();
    let nothing: *const i32 = null();
    println!("空的吗：{} {}", second.is_null(), nothing.is_null());

    // 指针可以加偏移，单位是元素，不是字节。
    // SAFETY: 1 和 2 都在这个三元素的数组里，此时没有引用指向它。
    unsafe {
        println!("第 2 个：{}", *start.add(1));
        *start.add(2) = 950;
    }
    println!("改完：{limits:?}");

    // 不想自己判断空指针，用 as_ref 换成 Option<&T>。
    // SAFETY: 要么为空，要么指向活着的数组。
    unsafe {
        println!("{:?} {:?}", second.as_ref(), nothing.as_ref());
    }
    let mut slot: *mut i32 = null_mut();
    println!("还没有地址：{slot:?}");
    slot = &raw mut limits[0];
    println!("有了：{}", !slot.is_null());
}
