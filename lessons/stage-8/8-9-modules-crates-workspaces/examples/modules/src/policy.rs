mod rules;

const FALLBACK: u32 = 400;

pub fn nightly_limit(library: &str) -> u32 {
    rules::base(library)
}
