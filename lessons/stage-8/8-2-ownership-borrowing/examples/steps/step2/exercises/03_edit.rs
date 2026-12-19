fn add_version(identity: &mut String) {
    identity.push_str("/v2");
}

fn main() {
    let mut input = std::env::args().nth(1).expect("需要制度身份");
    add_version(&mut input);
    println!("更新：{input}");
}
