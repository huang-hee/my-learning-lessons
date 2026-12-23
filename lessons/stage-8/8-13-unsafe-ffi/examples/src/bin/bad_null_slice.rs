use std::ptr::null;

fn main() {
    let data: *const u8 = null();
    let length = std::env::args().count();
    // 错误示范：没有检查空指针。
    let bytes = unsafe { std::slice::from_raw_parts(data, length) };
    println!("{}", bytes.len());
}
