mod commands;
pub mod drafter;
pub mod policy;

use std::sync::Arc;

use tauri::{Builder, Context, Manager, Runtime};

use commands::Desk;
pub use commands::window_closed;
use drafter::Drafter;
use policy::PolicySource;

// 能力文件或 tauri.conf.json 有错时，build.rs 把 Tauri 说的原因带到这里
#[cfg(broken_config)]
compile_error!(concat!(
    "tauri.conf.json 或 capabilities 有错，要改的是它们，不是这一行：",
    env!("CONFIG_PROBLEM")
));

/// 制度从哪里读、说明由谁写。真窗口和判题传入不同的实现。
#[derive(Clone)]
pub struct Backend {
    pub source: Arc<dyn PolicySource>,
    pub drafter: Arc<dyn Drafter>,
}

// region configure
/// 真窗口和测试共用的装配：命令、共享状态、窗口事件都在这里接上。
pub fn configure<R: Runtime>(builder: Builder<R>, backend: Backend) -> Builder<R> {
    builder
        .manage(Desk::new(backend))
        .invoke_handler(tauri::generate_handler![
            commands::read_policy,
            commands::reading_history,
            commands::explain_policy,
            commands::stop_explaining,
        ])
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::Destroyed = event {
                window_closed(window.app_handle(), window.label());
            }
        })
}
// endregion configure

/// 编译时读入 tauri.conf.json、capabilities 和 web 目录。
pub fn context<R: Runtime>() -> Context<R> {
    tauri::generate_context!()
}
