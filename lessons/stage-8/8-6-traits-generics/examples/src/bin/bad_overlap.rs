trait Describe {
    fn describe(&self) -> String;
}

impl<T: std::fmt::Display> Describe for T {
    fn describe(&self) -> String {
        format!("{self}")
    }
}

impl Describe for u32 {
    fn describe(&self) -> String {
        format!("{self} yuan")
    }
}

fn main() {}
