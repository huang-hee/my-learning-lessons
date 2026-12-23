use std::panic::catch_unwind;

extern "C" fn limit_of(text: *const u8) -> u32 {
    if text.is_null() {
        panic!("没有收到制度键");
    }
    650
}

fn main() {
    let result = catch_unwind(|| limit_of(std::ptr::null()));
    println!("外层接住了吗：{}", result.is_err());
}
