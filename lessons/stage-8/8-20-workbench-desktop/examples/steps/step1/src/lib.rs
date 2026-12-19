mod policy;
mod reports;

pub use policy::{Answer, Citation, Policy, ask_policy, read_policy};
pub use reports::{Desktop, FileStore, Notice, Notifier, Receipt, Report, ReportDraft};

use std::fmt;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Error {
    UnknownPolicy,
    InvalidQuestion,
    UnsupportedAction,
    InvalidReport,
    UnknownApproval,
    Storage,
    Unimplemented,
}

impl fmt::Display for Error {
    fn fmt(&self, out: &mut fmt::Formatter<'_>) -> fmt::Result {
        out.write_str(match self {
            Self::UnknownPolicy => "找不到指定库中的这一版制度。",
            Self::InvalidQuestion => "提问需要包含 1 到 240 个字符。",
            Self::UnsupportedAction => "工作台只允许保存核对报告。",
            Self::InvalidReport => "报告标题需要 1 到 100 个字符，正文需要 1 到 2000 个字符。",
            Self::UnknownApproval => "这项待确认操作不存在或已处理。",
            Self::Storage => "本地报告读取或保存失败，请检查数据目录。",
            Self::Unimplemented => "此步骤尚未实现。",
        })
    }
}

impl std::error::Error for Error {}
