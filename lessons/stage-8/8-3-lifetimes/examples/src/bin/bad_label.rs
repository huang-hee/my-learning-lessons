fn normalized<'a>(record: &'a str) -> &'a str {
    let owned = record.to_lowercase();
    &owned
}

fn normalized_forever(record: &str) -> &'static str {
    record.trim()
}

fn main() {
    println!("{}", normalized("Travel"));
    println!("{}", normalized_forever(" travel "));
}
