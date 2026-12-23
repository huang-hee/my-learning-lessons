use std::sync::{Arc, Mutex};

use semver::Version;
use serde::Serialize;
use tauri::ipc::Channel;
use tauri::{AppHandle, Manager, Runtime, State};
use tauri_plugin_updater::{Update, UpdaterExt};
use tokio::sync::oneshot;

use crate::Backend;
use crate::commands::Saving;
use crate::error::AppError;
use crate::guard::Guard;
use crate::site::InstallSite;

// region state
#[derive(Default)]
enum Stage {
    #[default]
    Idle,
    /// 找到了可以安装的更新。
    Found(Box<Update>),
    Installing,
}

/// 更新进行到哪一步，由 `configure` 交给 Tauri 保管。
#[derive(Default)]
pub struct Updates(Mutex<Stage>);
// endregion state

// region message
#[derive(Debug, Clone, Serialize)]
pub struct NewVersion {
    version: String,
    notes: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum UpdateEvent {
    Downloading { received: usize, total: Option<u64> },
    Verified,
    Installed { version: String },
}
// endregion message

// region newer
/// 稳定通道：版本更高，并且不是预发布版。
pub fn is_newer_stable(current: &Version, candidate: &Version) -> bool {
    candidate.pre.is_empty() && candidate.cmp_precedence(current).is_gt()
}
// endregion newer

// region check
#[tauri::command]
pub async fn check_update<R: Runtime>(
    app: AppHandle<R>,
    backend: State<'_, Backend>,
    updates: State<'_, Updates>,
) -> Result<Option<NewVersion>, AppError> {
    let offline = |_| AppError::new("check_failed", "现在查不到更新，稍后再试。");
    let idle = backend.limits.idle;
    let update = app
        .updater_builder()
        .timeout(backend.limits.check)
        // 查更新和下载都用这个客户端：这么久没有新内容就断开
        .configure_client(move |client| client.read_timeout(idle))
        .build()
        .map_err(offline)?
        .check()
        .await
        .map_err(offline)?;
    let guard = backend.guard(&app)?;
    // 退回过的版本不再提示，等更新的版本
    let update = update.filter(|update| {
        Version::parse(&update.version).is_ok_and(|version| !guard.is_rejected(&version))
    });

    let mut stage = updates.0.lock().unwrap();
    if matches!(*stage, Stage::Installing) {
        return Err(AppError::new("busy", "正在安装更新。"));
    }
    let found = update.as_ref().map(|update| NewVersion {
        version: update.version.clone(),
        notes: update.body.clone(),
    });
    *stage = update.map_or(Stage::Idle, |update| Stage::Found(Box::new(update)));
    Ok(found)
}
// endregion check

// region install
#[tauri::command]
pub async fn install_update<R: Runtime>(
    app: AppHandle<R>,
    backend: State<'_, Backend>,
    updates: State<'_, Updates>,
    on_event: Channel<UpdateEvent>,
) -> Result<(), AppError> {
    let update = {
        let mut stage = updates.0.lock().unwrap();
        match std::mem::replace(&mut *stage, Stage::Installing) {
            Stage::Found(update) => update,
            Stage::Installing => return Err(AppError::new("busy", "正在安装更新。")),
            Stage::Idle => {
                *stage = Stage::Idle;
                return Err(AppError::new("no_update", "没有可以安装的更新。"));
            }
        }
    };

    let result = download_and_replace(&app, &backend, &update, &on_event).await;
    *updates.0.lock().unwrap() = match result {
        Ok(()) => Stage::Idle,
        // 旧版还在，留着这个更新，用户可以再试一次
        Err(_) => Stage::Found(update),
    };
    result
}
// endregion install

// region replace
async fn download_and_replace<R: Runtime>(
    app: &AppHandle<R>,
    backend: &Backend,
    update: &Update,
    on_event: &Channel<UpdateEvent>,
) -> Result<(), AppError> {
    let mut ready = update.clone();
    ready.timeout = Some(backend.limits.download);

    let (stop, too_big) = oneshot::channel();
    let (mut received, mut stop) = (0, Some(stop));
    let progress = |chunk, total| {
        received += chunk;
        if received <= backend.limits.package {
            let _ = on_event.send(UpdateEvent::Downloading { received, total });
        } else if let Some(stop) = stop.take() {
            let _ = stop.send(());
        }
    };
    let package = tokio::select! {
        biased;
        // 插件会一直收下去，自己数着，超过上限就丢弃这次下载
        Ok(()) = too_big => return Err(AppError::new("untrusted", "更新包大得不正常，已经丢弃。")),
        package = ready.download(progress, || {}) => package.map_err(refused)?,
    };
    let _ = on_event.send(UpdateEvent::Verified);

    // 占住保存：Windows 上安装会直接退出应用，等确认的报告会跟着丢
    let saving = app.state::<Saving>();
    let _turn = saving
        .0
        .try_lock()
        .map_err(|_| AppError::new("busy", "等一下"))?;
    let guard = backend.guard(app)?;
    let site = Arc::clone(&backend.site);
    tauri::async_runtime::spawn_blocking(move || swap(site.as_ref(), &guard, &ready, &package))
        .await
        .unwrap_or_else(|error| Err(error.to_string()))
        .map_err(|_| AppError::new("install_failed", "没有装上，现在的版本可以继续用。"))?;
    let version = update.version.clone();
    let _ = on_event.send(UpdateEvent::Installed { version });
    Ok(())
}
// endregion replace

// region refused
/// 下载没有完成，和下载完但不可信，要分开告诉用户。
fn refused(error: tauri_plugin_updater::Error) -> AppError {
    use tauri_plugin_updater::Error::{Network, Reqwest};
    match error {
        Network(_) | Reqwest(_) => AppError::new("download_failed", "下载中断，稍后再试。"),
        _ => AppError::new("untrusted", "更新包没有通过签名核对，已经丢弃。"),
    }
}
// endregion refused

// region swap
/// 留下旧版，记下要观察的版本，再替换程序。顺序不能换。
fn swap(
    site: &dyn InstallSite,
    guard: &Guard,
    update: &Update,
    package: &[u8],
) -> Result<(), String> {
    let text = |error: std::io::Error| error.to_string();
    let version = Version::parse(&update.version).map_err(|error| error.to_string())?;
    site.back_up(&guard.kept()).map_err(text)?;
    guard.expect(&version).map_err(text)?;
    site.install(update, package).inspect_err(|_| {
        let _ = guard.settle();
    })
}
// endregion swap

// region started
/// 页面画出来以后调用一次，表示这个版本能用。
#[tauri::command]
pub fn confirm_started<R: Runtime>(
    app: AppHandle<R>,
    backend: State<'_, Backend>,
) -> Result<(), AppError> {
    let failed = |_| AppError::new("save_failed", "没能记下这次启动。");
    backend.guard(&app)?.settle().map_err(failed)
}
// endregion started
