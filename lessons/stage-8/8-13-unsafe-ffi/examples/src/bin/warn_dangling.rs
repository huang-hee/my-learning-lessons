use std::ffi::CString;

fn main() {
    let label = CString::new("每晚 650 元").unwrap().as_ptr();
    println!("空的吗：{}", label.is_null());
}
