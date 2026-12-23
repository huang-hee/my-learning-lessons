fn main() {
    let limit: Option<u32> = Some(650);
    let text = match limit {
        Some(value) => format!("每晚 {value}"),
    };
    println!("{text}");
}
