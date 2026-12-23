use std::path::{Path, PathBuf};
use std::{fs, io};

use semver::Version;
use serde::{Deserialize, Serialize};

/// 新版本最多试着启动几次。
const TRIALS: u32 = 2;

// region record
/// 更新前后要跨过重启记住的事，存在应用数据目录的 update.json 里。
#[derive(Debug, Default, Serialize, Deserialize)]
struct Record {
    /// 刚装上、还没有确认能用的版本，和它已经启动过的次数。
    trial: Option<(Version, u32)>,
    /// 退回过的版本，不再提示。
    rejected: Option<Version>,
}

/// 这次启动该怎么办。
#[derive(Debug, PartialEq, Eq)]
pub enum Start {
    /// 照常打开。
    Normal,
    /// 退回更新前留下的旧版。
    RollBack,
}

pub struct Guard(PathBuf);

impl Guard {
    pub fn new(data: &Path) -> Self {
        Self(data.join("update.json"))
    }

    /// 更新前的旧版留在这里。
    pub fn kept(&self) -> PathBuf {
        self.0.with_file_name("previous.app")
    }

    fn read(&self) -> Record {
        let text = fs::read(&self.0).unwrap_or_default();
        serde_json::from_slice(&text).unwrap_or_default()
    }

    fn write(&self, record: &Record) -> io::Result<()> {
        if let Some(folder) = self.0.parent() {
            fs::create_dir_all(folder)?;
        }
        let draft = self.0.with_extension("tmp");
        fs::write(&draft, serde_json::to_vec(record)?)?;
        fs::rename(draft, &self.0)
    }
}
// endregion record

impl Guard {
    // region decide
    /// 安装之前调用：接下来的几次启动要观察这个版本。
    pub fn expect(&self, version: &Version) -> io::Result<()> {
        let mut record = self.read();
        record.trial = Some((version.clone(), 0));
        self.write(&record)
    }

    /// 每次启动最先调用，窗口还没有打开。
    pub fn on_start(&self, running: &Version) -> io::Result<Start> {
        let mut record = self.read();
        let Some((version, starts)) = record.trial.take() else {
            return Ok(Start::Normal);
        };
        if version != *running {
            // 安装没有做完，运行的还是旧版
            self.write(&record)?;
            return Ok(Start::Normal);
        }
        if starts >= TRIALS {
            record.rejected = Some(version);
            self.write(&record)?;
            return Ok(Start::RollBack);
        }
        record.trial = Some((version, starts + 1));
        self.write(&record)?;
        Ok(Start::Normal)
    }
    // endregion decide

    // region settle
    /// 页面已经正常工作，或者安装没有成功，都不用再观察。
    pub fn settle(&self) -> io::Result<()> {
        let mut record = self.read();
        if record.trial.take().is_some() {
            self.write(&record)?;
        }
        Ok(())
    }

    pub fn is_rejected(&self, version: &Version) -> bool {
        self.read().rejected.as_ref() == Some(version)
    }
    // endregion settle
}
