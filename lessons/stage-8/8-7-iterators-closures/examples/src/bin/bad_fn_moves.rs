fn print_twice(make: impl Fn() -> String) {
    println!("{} {}", make(), make());
}

fn main() {
    let receipt = String::from("差旅告警回执");
    print_twice(move || receipt);
}
