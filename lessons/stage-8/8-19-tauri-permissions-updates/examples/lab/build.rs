fn main() {
    let commands = tauri_build::AppManifest::new().commands(&["read_note"]);
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(commands))
        .expect("无法处理 tauri.conf.json");
}
