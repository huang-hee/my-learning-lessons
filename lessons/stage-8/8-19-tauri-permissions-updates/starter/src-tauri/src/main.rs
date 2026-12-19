use std::net::SocketAddr;
use std::time::Duration;

use release_policy::{offer_release, release_base};
use tauri::{AppHandle, State};
use tauri_plugin_updater::UpdaterExt;

#[derive(Default)]
struct Lab(Option<SocketAddr>);

#[tauri::command]
fn policy_summary(app: AppHandle) -> String {
    let (policy, limit) =
        if app.package_info().version.major == 1 && app.package_info().version.minor == 0 {
            (1, 500)
        } else {
            (2, 650)
        };
    format!("travel/expense-policy v{policy} · 每晚 {limit} 元")
}

#[tauri::command]
async fn verify_update(app: AppHandle, lab: State<'_, Lab>) -> Result<String, String> {
    let address = lab.0.ok_or("普通启动未启用本地更新实验")?;
    verify_local_release(&app, address).await
}

// #region verify
async fn verify_local_release(app: &AppHandle, address: SocketAddr) -> Result<String, String> {
    if !app.config().plugins.0.contains_key("updater") {
        return Err("普通启动未启用本地更新实验".into());
    }
    let base = release_base(address).ok_or("只接受 127.0.0.1 和非零端口")?;
    let index = format!("{base}/latest.json").parse().map_err(describe)?;
    let updater = app
        .updater_builder()
        .endpoints(vec![index])
        .map_err(describe)?
        .timeout(Duration::from_secs(10))
        .no_proxy()
        .configure_client(|client| client.redirect(reqwest::redirect::Policy::none()))
        .version_comparator(|current, remote| offer_release(&current, &remote.version))
        .build()
        .map_err(describe)?;

    let Some(update) = updater.check().await.map_err(describe)? else {
        return Ok("没有更高的稳定版本".into());
    };
    if update.download_url.as_str() != format!("{base}/release.app.tar.gz") {
        return Err("下载地址必须是实验源的固定包路径".into());
    }
    update.download(|_, _| {}, || {}).await.map_err(describe)?;
    Ok(format!("{} 已通过签名验证，当前应用未替换", update.version))
}
// #endregion verify

fn describe(error: impl std::fmt::Display) -> String {
    error.to_string()
}

// #region run
fn main() {
    let mut args = std::env::args().skip(1);
    let mode = args.next();
    let lab = Lab(args.next().and_then(|address| address.parse().ok()));
    let verify_only = mode.as_deref() == Some("--verify-local-update");
    let address = lab.0;
    let context = tauri::generate_context!();
    let mut builder = tauri::Builder::default().plugin(tauri_plugin_dialog::init());
    if context.config().plugins.0.contains_key("updater") {
        builder = builder.plugin(tauri_plugin_updater::Builder::new().build());
    }
    builder
        .manage(lab)
        .invoke_handler(tauri::generate_handler![policy_summary, verify_update])
        .setup(move |app| {
            if verify_only {
                let handle = app.handle().clone();
                tauri::async_runtime::spawn(async move {
                    let result = match address {
                        Some(address) => verify_local_release(&handle, address).await,
                        None => Err("缺少本地实验地址".into()),
                    };
                    match result {
                        Ok(message) => {
                            println!("{message}");
                            handle.exit(0);
                        }
                        Err(message) => {
                            eprintln!("更新拒绝：{message}");
                            handle.exit(1);
                        }
                    }
                });
            }
            Ok(())
        })
        .run(context)
        .expect("无法启动差旅制度桌面应用");
}
// #endregion run
