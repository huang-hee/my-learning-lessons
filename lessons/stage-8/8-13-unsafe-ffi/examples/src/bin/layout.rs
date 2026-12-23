use std::mem::{offset_of, size_of};

struct RustPolicy {
    active: bool,
    limit: u32,
    level: u16,
}

#[repr(C)]
struct CPolicy {
    active: bool,
    limit: u32,
    level: u16,
}

fn main() {
    println!(
        "默认布局 {} 字节：active 在 {}，limit 在 {}，level 在 {}",
        size_of::<RustPolicy>(),
        offset_of!(RustPolicy, active),
        offset_of!(RustPolicy, limit),
        offset_of!(RustPolicy, level),
    );
    println!(
        "repr(C) {} 字节：active 在 {}，limit 在 {}，level 在 {}",
        size_of::<CPolicy>(),
        offset_of!(CPolicy, active),
        offset_of!(CPolicy, limit),
        offset_of!(CPolicy, level),
    );
}
