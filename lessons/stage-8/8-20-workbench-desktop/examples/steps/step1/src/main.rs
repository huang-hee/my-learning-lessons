#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::sync::{Arc, OnceLock};

use agent_workbench::guard::Start;
use agent_workbench::reports::{Report, ReportDraft};
use agent_workbench::site::{InstallSite, MacBundle, PluginOnly};
use agent_workbench::system::{LocalDisk, System, question};
use agent_workbench::{Backend, Limits, configure, context};
use tauri::plugin::TauriPlugin;
use tauri::{AppHandle, Manager, Wry};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons};
use tauri_plugin_notification::NotificationExt;

// region native-system
/// 真正的系统确认框和通知。它们由操作系统画出来，页面里的脚本点不到。
#[derive(Default)]
struct NativeSystem(OnceLock<AppHandle>);

impl System for NativeSystem {
    fn confirm(&self, draft: &ReportDraft) -> bool {
        let Some(app) = self.0.get() else {
            return false;
        };
        let mut dialog = app
            .dialog()
            .message(question(draft))
            .title("保存这份报告？")
            .buttons(MessageDialogButtons::OkCancelCustom(
                "保存".into(),
                "取消".into(),
            ));
        if let Some(window) = app.get_webview_window("main") {
            dialog = dialog.parent(&window);
        }
        dialog.blocking_show()
    }

    fn notify(&self, report: &Report) -> bool {
        // 反复试运行时设上它，不往系统的通知中心发东西
        if std::env::var_os("WORKBENCH_NO_NOTICE").is_some() {
            return false;
        }
        let Some(app) = self.0.get() else {
            return false;
        };
        let notice = app.notification().builder().title("报告已保存");
        notice.body(&report.title).show().is_ok()
    }
}
// endregion native-system

fn main() {
    let executable = std::env::current_exe().expect("找不到自己的程序文件");
    let site: Arc<dyn InstallSite> = match MacBundle::find(&executable) {
        Some(bundle) => Arc::new(bundle),
        None => Arc::new(PluginOnly),
    };
    let system = Arc::new(NativeSystem::default());
    let backend = Backend {
        system: Arc::clone(&system) as Arc<dyn System>,
        disk: Arc::new(LocalDisk),
        site,
        limits: Limits::default(),
    };
    let builder = tauri::Builder::default()
        .plugin(start_guard(backend.clone()))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init());
    configure(builder, backend)
        .setup(move |app| {
            let _ = system.0.set(app.handle().clone());
            Ok(())
        })
        .run(context())
        .expect("无法启动 Agent 工作台");
}

/// 和 8.19 一样：新版本两次没有确认可用，第三次启动时换回旧版。
fn start_guard(backend: Backend) -> TauriPlugin<Wry> {
    tauri::plugin::Builder::new("start-guard")
        .setup(move |app, _| {
            let guard = backend.guard(app).map_err(|error| error.message)?;
            if guard.on_start(&app.package_info().version)? == Start::RollBack {
                match backend.site.restore(&guard.kept()) {
                    Ok(()) => app.restart(),
                    Err(error) => eprintln!("没能退回旧版：{error}"),
                }
            }
            Ok(())
        })
        .build()
}
