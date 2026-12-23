struct Warnings<I> {
    lines: I,
    read: usize,
}

impl<'a, I: Iterator<Item = &'a str>> Iterator for Warnings<I> {
    type Item = u32;

    fn next(&mut self) -> Option<u32> {
        loop {
            let line = self.lines.next()?;
            self.read += 1;
            if let Some(amount) = amount_of(line) {
                return Some(amount);
            }
        }
    }
}

fn amount_of(line: &str) -> Option<u32> {
    line.strip_prefix("WARN ")?.parse().ok()
}

fn warnings() -> Warnings<impl Iterator<Item = &'static str>> {
    let lines = [
        "INFO 600",
        "WARN 680",
        "WARN unknown",
        "WARN 720",
        "WARN 810",
    ];
    Warnings {
        lines: lines.into_iter(),
        read: 0,
    }
}

fn main() {
    let mut amounts = warnings();
    println!("建好时读了 {} 行", amounts.read);
    println!("{:?}，读了 {} 行", amounts.next(), amounts.read);
    println!("{:?}，读了 {} 行", amounts.next(), amounts.read);

    println!("前两笔合计 {}", warnings().take(2).sum::<u32>());
    println!("最高 {:?}", warnings().max());
    for (index, amount) in warnings().enumerate() {
        println!("第 {} 笔 {amount}", index + 1);
    }
}
