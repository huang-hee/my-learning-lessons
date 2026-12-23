#[derive(Clone, Copy)]
struct Policy {
    library: String,
    version: u32,
}

fn main() {
    let policy = Policy {
        library: String::from("travel"),
        version: 2,
    };
    println!("{} {}", policy.library, policy.version);
}
