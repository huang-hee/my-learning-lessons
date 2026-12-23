use std::fmt::Display;

fn limit_text(version: u32) -> impl Display {
    match version {
        1 => 500,
        _ => "unknown",
    }
}

fn main() {
    println!("{}", limit_text(1));
}
