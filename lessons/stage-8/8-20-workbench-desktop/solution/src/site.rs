use std::path::{Path, PathBuf};
use std::{fs, io};

use tauri_plugin_updater::Update;

/// 真正替换程序文件的地方。判题传入只做记录的实现。
pub trait InstallSite: Send + Sync {
    /// 把当前版本复制到 kept，更新后打不开时要靠它退回。
    fn back_up(&self, kept: &Path) -> io::Result<()>;
    /// 用下载好的包替换程序。返回错误时，旧程序必须还在原处。
    fn install(&self, update: &Update, package: &[u8]) -> Result<(), String>;
    /// 用 kept 里的旧版换掉现在的程序。
    fn restore(&self, kept: &Path) -> io::Result<()>;
}

// region mac-bundle
/// macOS 上的 .app：整个目录就是程序。
pub struct MacBundle(PathBuf);

impl MacBundle {
    /// 从 …/差旅笔记.app/Contents/MacOS/travel-notes 找到 .app。直接用 cargo 运行时没有 .app。
    pub fn find(executable: &Path) -> Option<Self> {
        let app = executable.ancestors().nth(3)?;
        (app.extension()? == "app").then(|| Self(app.to_owned()))
    }
}

impl InstallSite for MacBundle {
    fn back_up(&self, kept: &Path) -> io::Result<()> {
        if kept.exists() {
            fs::remove_dir_all(kept)?;
        }
        copy_tree(&self.0, kept)
    }

    fn install(&self, update: &Update, package: &[u8]) -> Result<(), String> {
        // 插件会再验一次签名，解包到临时目录，再把新旧 .app 对调
        update.install(package).map_err(|error| error.to_string())
    }

    fn restore(&self, kept: &Path) -> io::Result<()> {
        // 先在旁边备好，再连着改两次名。第二次失败就换回去
        let ready = self.0.with_extension("restoring");
        let broken = self.0.with_extension("broken");
        for leftover in [&ready, &broken] {
            if leftover.exists() {
                fs::remove_dir_all(leftover)?;
            }
        }
        copy_tree(kept, &ready)?;
        fs::rename(&self.0, &broken)?;
        if let Err(error) = fs::rename(&ready, &self.0) {
            fs::rename(&broken, &self.0)?;
            return Err(error);
        }
        fs::remove_dir_all(broken)
    }
}
// endregion mac-bundle

/// 用 cargo 直接运行、或者还没有实现退回的平台：更新照常交给插件，只是没有旧版可退。
pub struct PluginOnly;

impl InstallSite for PluginOnly {
    fn back_up(&self, _kept: &Path) -> io::Result<()> {
        Ok(())
    }

    fn install(&self, update: &Update, package: &[u8]) -> Result<(), String> {
        update.install(package).map_err(|error| error.to_string())
    }

    fn restore(&self, _kept: &Path) -> io::Result<()> {
        Err(io::Error::other("这个平台没有留下旧版"))
    }
}

fn copy_tree(from: &Path, to: &Path) -> io::Result<()> {
    fs::create_dir_all(to)?;
    for entry in fs::read_dir(from)? {
        let entry = entry?;
        let target = to.join(entry.file_name());
        let kind = entry.file_type()?;
        if kind.is_dir() {
            copy_tree(&entry.path(), &target)?;
        } else if kind.is_file() {
            fs::copy(entry.path(), target)?;
        }
    }
    Ok(())
}
