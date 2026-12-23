use std::io::{self, ErrorKind};
use std::path::PathBuf;
use std::sync::Arc;
use std::sync::atomic::{AtomicU32, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};
use std::{fs, process};

use serde::{Deserialize, Serialize};

use crate::error::AppError;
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

impl ReportDraft {
    /// 去掉首尾空白，确认框里放不下、看不清的就拒绝。
    pub fn checked(self) -> Result<Self, AppError> {
        let draft = Self {
            title: self.title.trim().to_owned(),
            body: self.body.trim().to_owned(),
            sources: self.sources,
        };
        let within = |text: &str, most: usize| (1..=most).contains(&text.chars().count());
        let one_line = |text: &str, most| within(text, most) && !text.contains(misleading);
        // 正文只能用 \n 换行
        let lines: Vec<_> = draft.body.split('\n').collect();
        let valid = one_line(&draft.title, 100)
            && within(&draft.body, 500)
            && lines.len() <= 12
            && !lines.iter().any(|line| line.contains(misleading))
            && draft.sources.len() <= 5
            && draft.sources.iter().all(|source| one_line(source, 50));
        if valid {
            return Ok(draft);
        }
        Err(AppError::new(
            "invalid_report",
            "标题最多 100 个字，正文最多 500 个字、12 行，依据最多 5 条，都不能是空白，也不能有制表符等特殊字符。",
        ))
    }
}
// endregion draft

// region misleading
/// 会让确认框多出一行，或者让人看错内容的字符。
fn misleading(letter: char) -> bool {
    // 控制字符：回车、换页、制表、U+0085 等
    letter.is_control()
        // 行分隔符、段分隔符，不算控制字符，显示时一样换行
        || matches!(letter, '\u{2028}' | '\u{2029}')
        // 改变显示方向：存下的是 12，框里看到的可能是 21
        || matches!(letter, '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}')
}
// endregion misleading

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

    // region save
    /// 先写临时文件，写完整了再改名成正式文件。
    pub fn save(&self, draft: &ReportDraft) -> io::Result<Report> {
        fs::create_dir_all(&self.folder)?;
        let saved_at = now();
        let report = Report {
            id: new_id(saved_at),
            title: draft.title.clone(),
            body: draft.body.clone(),
            saved_at,
            sources: draft.sources.clone(),
        };
        let staging = self.folder.join(format!("{}.tmp", report.id));
        let bytes = serde_json::to_vec_pretty(&report)?;
        let written = self
            .disk
            .write(&staging, &bytes)
            .and_then(|()| fs::rename(&staging, staging.with_extension("json")));
        if let Err(error) = written {
            let _ = fs::remove_file(staging);
            return Err(error);
        }
        Ok(report)
    }
    // endregion save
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
