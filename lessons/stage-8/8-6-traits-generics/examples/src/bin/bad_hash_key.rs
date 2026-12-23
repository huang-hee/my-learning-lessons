use std::collections::HashMap;

#[derive(Debug, PartialEq)]
struct PolicyId {
    version: u32,
}

fn main() {
    let mut limits = HashMap::new();
    limits.insert(PolicyId { version: 2 }, 650);
}
