fn main() {
    if matches!(std::env::var("CARGO_CFG_TARGET_OS").as_deref(), Ok("macos"))
        && std::env::var_os("CARGO_FEATURE_NODE_ADDON").is_some()
    {
        println!("cargo:rustc-link-arg-cdylib=-Wl,-undefined,dynamic_lookup");
    }
}
