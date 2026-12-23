struct Record {
    text: String,
}

impl Record {
    fn or_default(&self, default: &str) -> &str {
        if self.text.is_empty() {
            default
        } else {
            &self.text
        }
    }
}

fn main() {
    let record = Record {
        text: String::new(),
    };
    println!("{}", record.or_default("未填写"));
}
