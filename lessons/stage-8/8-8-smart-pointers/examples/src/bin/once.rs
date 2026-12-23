use std::collections::HashMap;
use std::sync::{LazyLock, OnceLock};
use std::thread;

static DEFAULTS: LazyLock<HashMap<&str, u32>> = LazyLock::new(|| {
    println!("建默认额度表");
    HashMap::from([("v1", 500), ("v2", 650)])
});

static CURRENT: OnceLock<String> = OnceLock::new();

fn main() {
    println!("程序开始");
    thread::scope(|scope| {
        for version in ["v1", "v2"] {
            scope.spawn(move || DEFAULTS[version]);
        }
    });
    println!("v2 默认每晚 {} 元", DEFAULTS["v2"]);

    println!("设置前：{:?}", CURRENT.get());
    println!("第一次：{}", CURRENT.get_or_init(|| String::from("v2")));
    println!("第二次：{}", CURRENT.get_or_init(|| String::from("v9")));
    println!("再 set：{:?}", CURRENT.set(String::from("v9")));
}
