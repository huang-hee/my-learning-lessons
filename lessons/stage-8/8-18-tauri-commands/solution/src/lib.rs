use std::fs;
use std::io::Read;
use std::path::Path;

#[derive(Debug, PartialEq, Eq)]
pub struct PolicyDocument {
    pub library: &'static str,
    pub document: &'static str,
    pub version: u32,
    pub text: String,
}

#[derive(Debug, PartialEq, Eq)]
pub enum PolicyError {
    Denied,
    ReadFailed,
}

const MAX_POLICY_BYTES: u64 = 8 * 1024;

pub fn read_policy(
    root: &Path,
    library: &str,
    document: &str,
    version: u32,
) -> Result<PolicyDocument, PolicyError> {
    let filename = match (library, document, version) {
        ("travel", "expense-policy", 1) => "travel-expense-policy-v1.txt",
        ("travel", "expense-policy", 2) => "travel-expense-policy-v2.txt",
        _ => return Err(PolicyError::Denied),
    };
    let text = read_sample(root, &root.join(filename))?;
    Ok(PolicyDocument {
        library: "travel",
        document: "expense-policy",
        version,
        text,
    })
}

fn read_sample(root: &Path, path: &Path) -> Result<String, PolicyError> {
    let directory = fs::symlink_metadata(root).map_err(|_| PolicyError::ReadFailed)?;
    if directory.is_symlink() {
        return Err(PolicyError::Denied);
    }
    if !directory.is_dir() {
        return Err(PolicyError::ReadFailed);
    }

    let metadata = fs::symlink_metadata(path).map_err(|_| PolicyError::ReadFailed)?;
    if metadata.is_symlink() {
        return Err(PolicyError::Denied);
    }
    if !metadata.is_file() {
        return Err(PolicyError::ReadFailed);
    }

    let file = fs::File::open(path).map_err(|_| PolicyError::ReadFailed)?;
    let mut bytes = Vec::new();
    file.take(MAX_POLICY_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| PolicyError::ReadFailed)?;
    if bytes.len() as u64 > MAX_POLICY_BYTES {
        return Err(PolicyError::ReadFailed);
    }
    String::from_utf8(bytes).map_err(|_| PolicyError::ReadFailed)
}
