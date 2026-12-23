use std::panic::catch_unwind;

/// 返回 0 表示失败。
extern "C" fn limit_of(text: *const u8) -> u32 {
    let result = catch_unwind(|| {
        if text.is_null() {
            panic!("没有收到制度键");
        }
        650
    });
    result.unwrap_or(0)
}

fn main() {
    println!("得到 {}", limit_of(std::ptr::null()));
    println!("进程还活着，再查一次：{}", limit_of(b"travel".as_ptr()));
}
