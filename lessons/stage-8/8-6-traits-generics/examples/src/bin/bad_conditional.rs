use std::fmt::Display;

struct Labeled<T> {
    value: T,
}

impl<T: Display> Labeled<T> {
    fn line(&self) -> String {
        format!("{}", self.value)
    }
}

struct Draft;

fn main() {
    let draft = Labeled { value: Draft };
    println!("{}", draft.line());
}
