fn main() {
    let receipt = String::from("差旅告警回执");
    let into_receipt = move || receipt;
    println!("{}", into_receipt());
    println!("{}", into_receipt());
}
