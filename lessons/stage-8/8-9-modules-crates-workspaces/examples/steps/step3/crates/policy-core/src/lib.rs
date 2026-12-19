mod fixtures;
mod policy;

pub use policy::nightly_limit;

#[cfg(feature = "details")]
pub fn explain_limit(library: &str, document: &str, version: u32) -> Option<String> {
    nightly_limit(library, document, version)
        .map(|limit| format!("核对依据：{library}/{document} v{version}，住宿上限 {limit} 元/晚"))
}
