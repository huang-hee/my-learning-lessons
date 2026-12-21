#[cfg(feature = "native")]
fn main() {
    let manifest = tauri_build::AppManifest::new().commands(&["desktop_local", "desktop_request"]);
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(manifest))
        .expect("无法生成桌面核对窗口的权限清单");
}

#[cfg(not(feature = "native"))]
fn main() {}
