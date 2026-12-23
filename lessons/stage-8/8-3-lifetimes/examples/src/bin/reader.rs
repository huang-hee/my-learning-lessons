struct Reader<'a> {
    rest: &'a str,
}

impl<'a> Reader<'a> {
    fn next_line(&mut self) -> &'a str {
        let (line, rest) = self.rest.split_once('\n').unwrap_or((self.rest, ""));
        self.rest = rest;
        line
    }
}

fn first_line(text: &str) -> &str {
    let mut reader = Reader { rest: text };
    reader.next_line()
}

fn main() {
    let text = String::from("travel/v1\ntravel/v2\nfinance/v2");
    let mut reader = Reader { rest: &text };
    let first = reader.next_line();
    let second = reader.next_line();
    println!("{first} 和 {second}");
    println!("读取器已经释放：{}", first_line(&text));
}
