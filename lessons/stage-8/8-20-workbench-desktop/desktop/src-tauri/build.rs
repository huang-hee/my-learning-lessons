fn main() {
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(
        tauri_build::AppManifest::new().commands(&[
            "ask_policy",
            "read_policy",
            "prepare_report",
            "resolve_report",
            "list_reports",
        ]),
    ))
    .expect("无法生成工作台的权限清单");
}
