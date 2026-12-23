struct Warnings<I> {
    lines: I,
}

impl<'a, I: Iterator<Item = &'a str>> Iterator for Warnings<I> {
    type Item = u32;

    fn next(&mut self) -> Option<u32> {
        let line = self.lines.next()?;
        let amount = line.strip_prefix("WARN ")?;
        amount.parse().ok()
    }
}

fn main() {
    let lines = ["WARN 680", "INFO 600", "WARN 720", "WARN 810"];
    let amounts = Warnings {
        lines: lines.into_iter(),
    };
    println!("{:?}", amounts.collect::<Vec<_>>());
}
