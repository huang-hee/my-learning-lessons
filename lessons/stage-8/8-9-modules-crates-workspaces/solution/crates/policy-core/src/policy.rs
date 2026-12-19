use crate::fixtures;

pub fn nightly_limit(library: &str, document: &str, version: u32) -> Option<u32> {
    fixtures::lookup(library, document, version)
}
