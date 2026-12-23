fn main() {
    // 列在这里的命令由 Tauri 生成 allow-*、deny-* 权限，没有放行就不能调用
    let commands = tauri_build::AppManifest::new().commands(&[
        "ask_policy",
        "read_policy",
        "list_reports",
        "save_report",
        "check_update",
        "install_update",
        "confirm_started",
        "restart_app",
    ]);
    check(tauri_build::Attributes::new().app_manifest(commands));
}

/// 配置写错时不在这里 panic，交给 src/lib.rs 报成编译错误，结果里就能直接看到原文。
fn check(attributes: tauri_build::Attributes) {
    println!("cargo::rustc-check-cfg=cfg(broken_config)");
    for path in ["build.rs", "Cargo.toml", "tauri.conf.json", "capabilities"] {
        println!("cargo::rerun-if-changed={path}");
    }
    let Err(error) = tauri_build::try_build(attributes) else {
        return;
    };
    // Tauri 只说 JSON 的第几行不对，没说是哪个文件
    let mut reason = error.to_string();
    for file in std::fs::read_dir("capabilities")
        .into_iter()
        .flatten()
        .flatten()
    {
        let text = std::fs::read_to_string(file.path()).unwrap_or_default();
        if let Err(error) = serde_json::from_str::<serde_json::Value>(&text) {
            reason = format!("{} {error}", file.path().display());
        }
    }
    // 权限名写错时，后面跟着几百个可用的名字
    let reason = reason.split(", expected one of").next().unwrap_or_default();
    println!("cargo::rustc-cfg=broken_config");
    println!(
        "cargo::rustc-env=CONFIG_PROBLEM={}",
        reason.replace('\n', " ")
    );
}
