fn main() {
    let manifest = tauri_build::AppManifest::new().commands(&["read_policy"]);
    let attributes = tauri_build::Attributes::new().app_manifest(manifest);
    tauri_build::try_build(attributes).expect("无法生成 Tauri 应用清单");
}
