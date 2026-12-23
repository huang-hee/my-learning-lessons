struct PolicyRef {
    library: &str,
}

fn main() {
    let policy = PolicyRef { library: "travel" };
    println!("{}", policy.library);
}
