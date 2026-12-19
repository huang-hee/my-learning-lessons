#[derive(Debug, PartialEq, Eq)]
pub struct PolicyRef<'a> {
    pub library: &'a str,
    pub document: &'a str,
    pub version: &'a str,
}

pub fn parse_policy(record: &str) -> Option<PolicyRef<'_>> {
    let (library, rest) = record.split_once('/')?;
    let (document, version) = rest.split_once('@')?;

    let library = library.trim();
    let document = document.trim();
    let version = version.trim();

    for field in [library, document, version] {
        if field.is_empty() || field.contains('/') || field.contains('@') {
            return None;
        }
    }

    Some(PolicyRef {
        library,
        document,
        version,
    })
}

pub fn select_policy<'a>(_record: &'a str, _expected_library: &str) -> Option<PolicyRef<'a>> {
    None
}
