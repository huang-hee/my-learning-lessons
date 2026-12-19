#[derive(PartialEq)]
struct Policy {
    nightly_limit: u32,
}

impl PartialEq for Policy {
    fn eq(&self, other: &Self) -> bool {
        self.nightly_limit == other.nightly_limit
    }
}

fn main() {}
