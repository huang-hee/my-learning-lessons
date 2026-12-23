use std::process;
use std::sync::atomic::{AtomicU32, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};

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
}
// endregion report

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
