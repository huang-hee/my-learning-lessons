struct Policy {
    library: String,
    document: String,
    version: u32,
}

fn main() {
    let policy = Policy {
        library: String::from("travel"),
        document: String::from("expense-policy"),
        version: 2,
    };
    let library = policy.library;
    println!("拿走了 {library}");
    println!("还能读 {} v{}", policy.document, policy.version);
}
