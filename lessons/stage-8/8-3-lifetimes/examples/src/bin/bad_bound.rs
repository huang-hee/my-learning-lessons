use std::fmt::Display;

fn keep<T: Display + 'static>(value: T) {
    println!("可以一直留着：{value}");
}

fn main() {
    let record = String::from("travel");
    keep(&record);
}
