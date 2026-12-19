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
    let _ = (root, filename);
    Err(PolicyError::ReadFailed)
}
