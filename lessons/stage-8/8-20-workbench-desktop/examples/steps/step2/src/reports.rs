use std::io::{self, ErrorKind};
use std::path::PathBuf;
use std::sync::Arc;
use std::sync::atomic::{AtomicU32, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};
use std::{fs, process};

use serde::{Deserialize, Serialize};

use crate::system::Disk;

// region draft
/// 页面交来的报告。字段都可能是任何内容，先 checked 再用。
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct ReportDraft {
    pub title: String,
    pub body: String,
    /// 依据，例如「差旅与报销 · 第 2 版」。
    #[serde(default)]
    pub sources: Vec<String>,
}
// endregion draft

// region report
/// 存在磁盘上的报告，一份一个 JSON 文件。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Report {
    pub id: String,
    pub title: String,
    pub body: String,
    /// 保存时间，毫秒。早期的文件没有这两项，读成 0 和空列表。
    #[serde(default)]
    pub saved_at: u64,
    #[serde(default)]
    pub sources: Vec<String>,
}

#[derive(Debug, Default, PartialEq, Eq, Serialize)]
pub struct Saved {
    pub reports: Vec<Report>,
    /// 读不出来、已经挪到一边的文件有几个。
    pub damaged: usize,
}
// endregion report

pub struct ReportStore {
    folder: PathBuf,
    disk: Arc<dyn Disk>,
}

impl ReportStore {
    pub fn new(folder: PathBuf, disk: Arc<dyn Disk>) -> Self {
        Self { folder, disk }
    }

    // region list
    /// 按保存先后列出报告。坏文件改名留着，不影响其他报告。
    pub fn list(&self) -> io::Result<Saved> {
        let entries = match fs::read_dir(&self.folder) {
            Ok(entries) => entries,
            // 还没有保存过
            Err(error) if error.kind() == ErrorKind::NotFound => return Ok(Saved::default()),
            Err(error) => return Err(error),
        };
        let mut saved = Saved::default();
        for entry in entries {
            let path = entry?.path();
            match path.extension().and_then(|extension| extension.to_str()) {
                Some("json") => {
                    let bytes = self.disk.read(&path)?;
                    match serde_json::from_slice(&bytes) {
                        Ok(report) => saved.reports.push(report),
                        Err(_) => {
                            // 改名失败也不要紧，下次打开还会再试
                            let _ = fs::rename(&path, path.with_extension("damaged"));
                            saved.damaged += 1;
                        }
                    }
                }
                Some("damaged") => saved.damaged += 1,
                // 没写完的 .tmp 和其他文件
                _ => {}
            }
        }
        saved.reports.sort_by(|one, other| one.id.cmp(&other.id));
        Ok(saved)
    }
    // endregion list
}

/// 现在的时间，毫秒。
pub fn now() -> u64 {
    let since = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default();
    since.as_millis() as u64
}

/// 时间在前，文件名排序就是保存的先后；后面两段防止同一毫秒重名。
pub fn new_id(saved_at: u64) -> String {
    static NEXT: AtomicU32 = AtomicU32::new(0);
    let number = NEXT.fetch_add(1, Ordering::Relaxed);
    format!("{saved_at:013}-{:08x}-{number:04x}", process::id())
}
