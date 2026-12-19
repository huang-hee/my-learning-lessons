#[derive(Debug, PartialEq, Eq)]
pub struct Warning<'a> {
    pub scope: &'a str,
    pub amount: u32,
}

#[derive(Debug, Default, PartialEq, Eq)]
pub struct Stats {
    pub count: usize,
    pub total: u64,
}

pub fn parse_warning(_line: &str) -> Option<Warning<'_>> {
    None
}

pub fn scope_matcher(_scope: String) -> impl Fn(&str) -> bool {
    |_| false
}

pub fn matching_amounts<'a>(
    _lines: impl Iterator<Item = &'a str> + 'a,
    _scope: String,
) -> impl Iterator<Item = u32> + 'a {
    std::iter::empty()
}

pub fn summarize(_amounts: impl Iterator<Item = u32>, _limit: usize) -> Stats {
    Stats::default()
}
