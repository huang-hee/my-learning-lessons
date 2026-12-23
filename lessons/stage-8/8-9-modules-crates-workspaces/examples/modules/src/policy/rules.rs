pub(super) fn base(library: &str) -> u32 {
    match library {
        "travel" => 650,
        "finance" => 420,
        _ => super::FALLBACK,
    }
}
