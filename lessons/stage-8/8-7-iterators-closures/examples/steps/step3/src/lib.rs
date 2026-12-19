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

pub fn parse_warning(line: &str) -> Option<Warning<'_>> {
    let mut fields = line.split_ascii_whitespace();
    if fields.next()? != "WARN" {
        return None;
    }

    let scope = fields.next()?;
    let amount = fields.next()?.parse::<u32>().ok()?;
    if fields.next().is_some() {
        return None;
    }

    Some(Warning { scope, amount })
}

pub fn scope_matcher(scope: String) -> impl Fn(&str) -> bool {
    move |candidate| candidate == scope
}

pub fn matching_amounts<'a>(
    lines: impl Iterator<Item = &'a str> + 'a,
    scope: String,
) -> impl Iterator<Item = u32> + 'a {
    let matches_scope = scope_matcher(scope);

    lines.filter_map(move |line| {
        let warning = parse_warning(line)?;
        matches_scope(warning.scope).then_some(warning.amount)
    })
}

pub fn summarize(amounts: impl Iterator<Item = u32>, limit: usize) -> Stats {
    amounts
        .take(limit)
        .fold(Stats::default(), |mut stats, amount| {
            stats.count += 1;
            stats.total += u64::from(amount);
            stats
        })
}
