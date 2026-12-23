use std::sync::Arc;

use tauri::plugin::TauriPlugin;
use tauri::{Url, Wry};
use tauri_plugin_deep_link::DeepLinkExt;
use travel_notes::guard::Start;
use travel_notes::site::{InstallSite, MacBundle, PluginOnly};
use travel_notes::{Backend, Limits, configure, context, links};

mod lab;

fn main() {
    let executable = std::env::current_exe().expect("找不到自己的程序文件");
    let site: Arc<dyn InstallSite> = match MacBundle::find(&executable) {
        Some(bundle) => Arc::new(bundle),
        None => Arc::new(PluginOnly),
    };
    let backend = Backend {
        site,
        limits: Limits::default(),
    };

    // region plugins
    // 单实例排在最前面：第二个进程在这里就退出，不会再走一遍后面的启动过程
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, arguments, _| {
            links::open(app, &arguments);
        }))
        .plugin(start_guard(backend.clone()))
        .plugin(tauri_plugin_deep_link::init());
    // endregion plugins

    let mut context = context();
    let lab = lab::enabled();
    if lab {
        lab::hide_windows(&mut context);
    }
    configure(builder, backend)
        .setup(move |app| {
            // region deep-link
            // Windows 和 Linux 上，点链接会带着参数启动程序；macOS 随后以事件送来
            if let Some(urls) = app.deep_link().get_current()? {
                links::open(app.handle(), &texts(&urls));
            }
            let handle = app.handle().clone();
            app.deep_link().on_open_url(move |event| {
                links::open(&handle, &texts(&event.urls()));
            });
            // endregion deep-link
            if lab {
                lab::run(app);
            }
            Ok(())
        })
        .run(context)
        .expect("无法启动差旅笔记");
}

fn texts(urls: &[Url]) -> Vec<String> {
    urls.iter().map(Url::to_string).collect()
}

// region start-guard
/// 插件的 setup 早于窗口创建。新版本反复打不开时，在这里就换回旧版。
fn start_guard(backend: Backend) -> TauriPlugin<Wry> {
    tauri::plugin::Builder::new("start-guard")
        .setup(move |app, _| {
            let guard = backend.guard(app).map_err(|error| error.message)?;
            let running = &app.package_info().version;
            if guard.on_start(running)? == Start::RollBack {
                match backend.site.restore(&guard.kept()) {
                    Ok(()) if lab::enabled() => lab::finish(app, "已换回旧版，下次启动生效"),
                    Ok(()) => app.restart(),
                    // 这个平台没有留下旧版，只能照常打开，页面要是还能用，就能检查更新
                    Err(error) => eprintln!("没能退回旧版：{error}"),
                }
            }
            Ok(())
        })
        .build()
}
// endregion start-guard
