use std::fs;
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

const MAX_POLICY_BYTES: usize = 8 * 1024;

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
    let text = fs::read_to_string(root.join(filename)).map_err(|_| PolicyError::ReadFailed)?;
    if text.len() > MAX_POLICY_BYTES {
        return Err(PolicyError::ReadFailed);
    }
    Ok(PolicyDocument {
        library: "travel",
        document: "expense-policy",
        version,
        text,
    })
}
