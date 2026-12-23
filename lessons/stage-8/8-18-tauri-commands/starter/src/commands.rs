use tauri::{AppHandle, Runtime};

use crate::Backend;

/// 所有命令共用的状态，由 `configure` 交给 Tauri 保管。
#[allow(dead_code)] // 第一步的命令会用到 backend
pub struct Desk {
    backend: Backend,
}

impl Desk {
    pub fn new(backend: Backend) -> Self {
        Self { backend }
    }
}

/// 窗口关闭后，停掉它发起的说明。第三步实现。
pub fn window_closed<R: Runtime>(_app: &AppHandle<R>, _label: &str) {}
