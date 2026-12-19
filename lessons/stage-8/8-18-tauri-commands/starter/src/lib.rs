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
    let _ = (root, library, document, version);
    Err(PolicyError::ReadFailed)
}
