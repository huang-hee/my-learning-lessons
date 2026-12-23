//! 制度从哪里读：命令只依赖 `PolicySource`，换成慢磁盘或测试替身都不用改命令。

use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};

use serde::Serialize;

const MAX_POLICY_BYTES: u64 = 8 * 1024;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct PolicyDocument {
    pub library: String,
    pub document: String,
    pub version: u32,
    pub text: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PolicyError {
    /// 库、文档、版本的组合没有登记
    Denied,
    /// 登记过，但文件缺失、过大或不是 UTF-8
    ReadFailed,
}

/// 同步读取：调用的线程会一直等到读完。
pub trait PolicySource: Send + Sync + 'static {
    fn read(
        &self,
        library: &str,
        document: &str,
        version: u32,
    ) -> Result<PolicyDocument, PolicyError>;
}

/// 从一个固定目录读取登记过的样本。
pub struct SampleDirectory(pub PathBuf);

impl PolicySource for SampleDirectory {
    // region read-sample
    fn read(
        &self,
        library: &str,
        document: &str,
        version: u32,
    ) -> Result<PolicyDocument, PolicyError> {
        let filename = match (library, document, version) {
            ("travel", "expense-policy", 1) => "travel-expense-policy-v1.txt",
            ("travel", "expense-policy", 2) => "travel-expense-policy-v2.txt",
            _ => return Err(PolicyError::Denied),
        };
        Ok(PolicyDocument {
            library: library.to_owned(),
            document: document.to_owned(),
            version,
            text: read_regular_file(&self.0.join(filename))?,
        })
    }
    // endregion read-sample
}

// region read-file
fn read_regular_file(path: &Path) -> Result<String, PolicyError> {
    // symlink_metadata 看的是链接本身，不会跟着链接走到目录外面
    let metadata = fs::symlink_metadata(path).map_err(|_| PolicyError::ReadFailed)?;
    if !metadata.is_file() {
        return Err(PolicyError::ReadFailed);
    }
    let file = fs::File::open(path).map_err(|_| PolicyError::ReadFailed)?;
    let mut bytes = Vec::new();
    // 多读一个字节，才分得出「刚好到上限」和「超过上限」
    file.take(MAX_POLICY_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| PolicyError::ReadFailed)?;
    if bytes.len() as u64 > MAX_POLICY_BYTES {
        return Err(PolicyError::ReadFailed);
    }
    String::from_utf8(bytes).map_err(|_| PolicyError::ReadFailed)
}
// endregion read-file
