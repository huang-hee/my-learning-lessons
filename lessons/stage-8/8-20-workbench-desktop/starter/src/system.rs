use std::fs::{self, File};
use std::io::{self, Write};
use std::path::Path;

use crate::reports::{Report, ReportDraft};

/// 操作系统替应用做的事。真窗口用系统对话框和通知，判题换成自己的实现。
pub trait System: Send + Sync {
    /// 弹出系统确认框，用户点了保存才返回 true。会一直等到用户回答。
    /// 传进来的必须就是随后要保存的那一份。
    fn confirm(&self, draft: &ReportDraft) -> bool;
    /// 把通知交给操作系统，交不出去时返回 false。
    /// 交出去不等于用户看到了：他可能关掉了通知，系统不会告诉应用。
    fn notify(&self, report: &Report) -> bool;
}

/// 读写文件。磁盘可能很慢，也可能写到一半失败。
pub trait Disk: Send + Sync {
    fn read(&self, path: &Path) -> io::Result<Vec<u8>>;
    fn write(&self, path: &Path, bytes: &[u8]) -> io::Result<()>;
}

// region question
/// 确认框里的文字。报告有什么，这里就写什么，不截短。
pub fn question(draft: &ReportDraft) -> String {
    let sources = match draft.sources.as_slice() {
        [] => "没有".to_owned(),
        some => some.join("、"),
    };
    format!("{}\n依据：{sources}\n\n{}", draft.title, draft.body)
}
// endregion question

pub struct LocalDisk;

impl Disk for LocalDisk {
    fn read(&self, path: &Path) -> io::Result<Vec<u8>> {
        fs::read(path)
    }

    /// 返回时内容已经真正写到磁盘上，不只是在系统缓存里。
    fn write(&self, path: &Path, bytes: &[u8]) -> io::Result<()> {
        let mut file = File::create(path)?;
        file.write_all(bytes)?;
        file.sync_all()
    }
}
