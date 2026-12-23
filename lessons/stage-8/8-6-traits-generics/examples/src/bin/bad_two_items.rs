trait Source {
    type Item;
    fn next_item(&mut self) -> Option<Self::Item>;
}

struct Versions(u32);

impl Source for Versions {
    type Item = u32;
    fn next_item(&mut self) -> Option<u32> {
        Some(self.0)
    }
}

impl Source for Versions {
    type Item = String;
    fn next_item(&mut self) -> Option<String> {
        Some(format!("v{}", self.0))
    }
}

fn main() {
    let _ = Versions(1);
}
