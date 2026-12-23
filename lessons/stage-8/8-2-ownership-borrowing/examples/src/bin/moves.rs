fn archive(identity: String) {
    println!("归档 {identity}");
}

fn draft() -> String {
    let mut identity = String::from("travel");
    identity.push_str("/draft");
    identity
}

fn add_version(mut identity: String) -> String {
    identity.push_str("/v2");
    identity
}

fn main() {
    let identity = draft();
    let identity = add_version(identity);
    println!("改好了：{identity}");
    archive(identity);
}
