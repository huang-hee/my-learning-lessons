use std::slice::from_raw_parts_mut;

fn halves(limits: &mut [u32], middle: usize) -> (&mut [u32], &mut [u32]) {
    let length = limits.len();
    assert!(middle <= length, "切分位置 {middle} 超过了长度 {length}");
    let start = limits.as_mut_ptr();
    // SAFETY: start 来自独占的 &mut，middle 不超过长度。
    // 两段都在原来的切片里，互不重叠，生命周期跟着入参。
    unsafe {
        (
            from_raw_parts_mut(start, middle),
            from_raw_parts_mut(start.add(middle), length - middle),
        )
    }
}

fn main() {
    let mut limits = [500, 650, 900];
    let (left, right) = halves(&mut limits, 1);
    left[0] += right[0];
    println!("{limits:?}");
}
