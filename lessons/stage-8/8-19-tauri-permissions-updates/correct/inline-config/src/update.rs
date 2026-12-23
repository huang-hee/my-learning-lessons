use std::sync::{Arc, Mutex};

use semver::Version;
use serde::Serialize;
use tauri::ipc::Channel;
use tauri::{AppHandle, Runtime, State};
use tauri_plugin_updater::{Update, UpdaterExt};

use crate::Backend;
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
    let checker = app.updater().map_err(offline)?;
    let update = match tokio::time::timeout(backend.limits.check, checker.check()).await {
        Ok(found) => found.map_err(offline)?,
        Err(_) => return Err(AppError::new("check_failed", "等太久了")),
    };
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
    let ready = update.clone();
    let received = std::sync::atomic::AtomicUsize::new(0);
    let limits = backend.limits;
    let package = {
        use std::sync::atomic::Ordering::SeqCst;
        let download = update.download(
            |chunk, total| {
                let received = received.fetch_add(chunk, SeqCst) + chunk;
                let _ = on_event.send(UpdateEvent::Downloading { received, total });
            },
            || {},
        );
        tokio::pin!(download);
        let begin = std::time::Instant::now();
        let (mut seen, mut since) = (0, begin);
        loop {
            tokio::select! {
                result = &mut download => break result.map_err(refused)?,
                _ = tokio::time::sleep(std::time::Duration::from_millis(20)) => {}
            }
            let now = received.load(SeqCst);
            if now > limits.package {
                return Err(AppError::new("untrusted", "太大"));
            }
            if now != seen {
                (seen, since) = (now, std::time::Instant::now());
            }
            if since.elapsed() > limits.idle || begin.elapsed() > limits.download {
                return Err(AppError::new("download_failed", "太慢"));
            }
        }
    };
    let _ = on_event.send(UpdateEvent::Verified);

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

/// 下载没有完成，和下载完但不可信，要分开告诉用户。
fn refused(error: tauri_plugin_updater::Error) -> AppError {
    use tauri_plugin_updater::Error::{Network, Reqwest};
    match error {
        Network(_) | Reqwest(_) => AppError::new("download_failed", "下载中断，稍后再试。"),
        _ => AppError::new("untrusted", "更新包没有通过签名核对，已经丢弃。"),
    }
}
// endregion replace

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

// region restart
/// 页面画出来以后调用一次，表示这个版本能用。
#[tauri::command]
pub fn confirm_started<R: Runtime>(
    app: AppHandle<R>,
    backend: State<'_, Backend>,
) -> Result<(), AppError> {
    let failed = |_| AppError::new("save_failed", "没能记下这次启动。");
    backend.guard(&app)?.settle().map_err(failed)
}

/// 用户决定什么时候重启。运行中的旧版不受安装影响。
#[tauri::command]
pub async fn restart_app<R: Runtime>(app: AppHandle<R>) {
    app.restart()
}
// endregion restart
