use std::ffi::{CStr, CString, c_char, c_int};

unsafe extern "C" {
    // 对任何整数都没有前提，可以声明成 safe。
    safe fn abs(value: c_int) -> c_int;
    // 要求地址有效、以 0 结尾，调用时得写 unsafe。
    fn strlen(text: *const c_char) -> usize;
}

fn main() {
    println!("abs(-650) = {}", abs(-650));

    // 交给 C：CString 在末尾补 0，用完前要让它活着。
    let label = CString::new("每晚 650 元").unwrap();
    // SAFETY: label 活到 main 结束，以 0 结尾。
    println!("strlen = {} 字节", unsafe { strlen(label.as_ptr()) });

    // 从 C 拿到：CStr 借用那段内存，不负责释放。
    let address = label.as_ptr();
    // SAFETY: 同上。
    let borrowed = unsafe { CStr::from_ptr(address) };
    println!("读回来 = {}", borrowed.to_str().unwrap());

    println!("中间有 0 = {:?}", CString::new("650\0元").is_err());
}
