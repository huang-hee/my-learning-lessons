fn main() {
    let manifest = tauri_build::AppManifest::new().commands(&["policy_summary", "verify_update"]);
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(manifest))
        .expect("无法生成桌面构建与权限配置");
}
