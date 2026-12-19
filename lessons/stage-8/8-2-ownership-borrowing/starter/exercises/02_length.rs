fn byte_count(identity: String) -> usize {
    identity.len()
}

fn main() {
    let input = std::env::args().nth(1).expect("需要制度身份");
    let bytes = byte_count(input);
    println!("字节数：{bytes}");
    println!("原文：{input}");
}
