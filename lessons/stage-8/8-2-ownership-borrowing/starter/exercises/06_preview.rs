fn publish(identity: &mut String) {
    let preview = identity.as_str();
    identity.push_str("/v2");
    println!("预览：{preview}");
    println!("更新：{identity}");
}

fn main() {
    let mut input = std::env::args().nth(1).expect("需要制度身份");
    publish(&mut input);
}
