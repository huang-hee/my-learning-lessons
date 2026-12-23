pub mod error;
pub mod guard;
pub mod links;
pub mod notes;
pub mod site;
pub mod update;

use std::sync::Arc;
use std::time::Duration;

use tauri::{AppHandle, Builder, Context, Manager, Runtime};

use error::AppError;
use guard::Guard;
use site::InstallSite;

// 能力文件或 tauri.conf.json 有错时，build.rs 把 Tauri 说的原因带到这里
#[cfg(broken_config)]
compile_error!(concat!(
    "tauri.conf.json 或 capabilities 有错，要改的是它们，不是这一行：",
    env!("CONFIG_PROBLEM")
));

// region limits
/// 更新服务可能不回应，也可能发个没完，每一样都有上限。
#[derive(Debug, Clone, Copy)]
pub struct Limits {
    /// 查一次更新最多等多久。
    pub check: Duration,
    /// 这么久没有收到新内容，就当连接断了。
    pub idle: Duration,
    /// 下载一个更新包最多花多久。
    pub download: Duration,
    /// 更新包最多多少字节。
    pub package: usize,
}

impl Default for Limits {
    fn default() -> Self {
        Self {
            check: Duration::from_secs(20),
            idle: Duration::from_secs(30),
            download: Duration::from_secs(30 * 60),
            package: 200 * 1024 * 1024,
        }
    }
}
// endregion limits

/// 真窗口和判题传入不同的安装动作和上限。
#[derive(Clone)]
pub struct Backend {
    pub site: Arc<dyn InstallSite>,
    pub limits: Limits,
}

impl Backend {
    /// 启动记录放在应用数据目录里。
    pub fn guard<R: Runtime>(&self, app: &AppHandle<R>) -> Result<Guard, AppError> {
        let data = app
            .path()
            .app_data_dir()
            .map_err(|_| AppError::new("save_failed", "找不到应用数据目录。"))?;
        Ok(Guard::new(&data))
    }
}

// region configure
/// 真窗口和判题共用的装配。
pub fn configure<R: Runtime>(builder: Builder<R>, backend: Backend) -> Builder<R> {
    let updater = tauri_plugin_updater::Builder::new()
        .default_version_comparator(|current, release| {
            update::is_newer_stable(&current, &release.version)
        })
        .build();
    builder
        .plugin(tauri_plugin_fs::init())
        .plugin(updater)
        .manage(backend)
        .manage(links::Requested::default())
        .manage(update::Updates::default())
        .invoke_handler(tauri::generate_handler![
            notes::save_note,
            links::take_requested_note,
            update::check_update,
            update::install_update,
            update::confirm_started,
            update::restart_app,
        ])
}
// endregion configure

/// 编译时读入 tauri.conf.json、capabilities 和 web 目录。
pub fn context<R: Runtime>() -> Context<R> {
    tauri::generate_context!()
}
