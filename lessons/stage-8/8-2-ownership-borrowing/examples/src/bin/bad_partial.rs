#[derive(Debug)]
struct Policy {
    library: String,
    version: u32,
}

fn main() {
    let policy = Policy {
        library: String::from("travel"),
        version: 2,
    };
    let library = policy.library;
    println!("{library} v{}", policy.version);
    println!("{policy:?}");
}
