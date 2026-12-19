#[derive(Debug, PartialEq, Eq)]
pub struct PolicyRef<'a> {
    pub library: &'a str,
    pub document: &'a str,
    pub version: &'a str,
}

pub fn parse_policy(record: &str) -> Option<PolicyRef<'_>> {
    Some(PolicyRef {
        library: record,
        document: record,
        version: record,
    })
}

pub fn select_policy<'a>(_record: &'a str, _expected_library: &str) -> Option<PolicyRef<'a>> {
    None
}
