use std::fmt::Display;

fn limit() -> impl Display {
    500
}

fn main() {
    let doubled = limit() * 2;
    println!("{doubled}");
}
