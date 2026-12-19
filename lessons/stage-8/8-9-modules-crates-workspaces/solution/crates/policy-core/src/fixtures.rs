pub(crate) fn lookup(library: &str, document: &str, version: u32) -> Option<u32> {
    match (library, document, version) {
        ("travel", "expense-policy", 1) => Some(500),
        ("travel", "expense-policy", 2) => Some(650),
        ("finance", "expense-policy", 1) => Some(420),
        _ => None,
    }
}
