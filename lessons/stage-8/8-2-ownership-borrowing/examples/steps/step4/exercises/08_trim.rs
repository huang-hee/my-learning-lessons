fn clean_identity(identity: &str) -> &str {
    identity.trim()
}

fn main() {
    let input = std::env::args().nth(1).expect("需要制度身份");
    let cleaned = clean_identity(&input);
    println!("清理：{cleaned}");
    println!("原文：[{input}]");
}
