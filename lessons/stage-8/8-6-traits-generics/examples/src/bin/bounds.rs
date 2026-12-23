use std::fmt::Display;

fn higher<T: PartialOrd>(a: T, b: T) -> T {
    if a > b { a } else { b }
}

fn announce(value: impl Display) -> String {
    format!("核对：{value}")
}

fn pair<A: Display, B: Display>(left: A, right: B) -> String {
    format!("{left} 和 {right}")
}

fn describe<A, B>(left: A, right: B) -> String
where
    A: Display + PartialEq<B>,
    B: Display,
{
    if left == right {
        format!("都是 {left}")
    } else {
        format!("{left} 不等于 {right}")
    }
}

fn main() {
    println!("{} {}", higher(500, 650), higher("v1", "v2"));
    println!("{} {}", announce(650), announce("travel"));
    println!("{}", pair("travel", 2));
    println!("{}", describe(String::from("v2"), "v2"));
    println!("{}", higher::<f64>(1.0, 2.5));
}
