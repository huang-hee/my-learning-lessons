use release_policy::{offer_release, release_base};
use semver::Version;

fn main() {
    println!("第一幕 · 更新源");
    for address in ["127.0.0.1:44391", "0.0.0.0:44391"] {
        let result = release_base(address.parse().expect("示例使用合法地址"));
        println!("{address} -> {}", result.as_deref().unwrap_or("拒绝"));
    }

    println!("第二幕 · 稳定通道");
    let current = Version::new(1, 0, 0);
    for candidate in ["1.1.0", "1.1.0-rc.1", "0.9.0"] {
        let version = Version::parse(candidate).expect("示例使用合法版本");
        let result = if offer_release(&current, &version) {
            "提供更新"
        } else {
            "保持当前版本"
        };
        println!("{current} -> {version}: {result}");
    }
}
