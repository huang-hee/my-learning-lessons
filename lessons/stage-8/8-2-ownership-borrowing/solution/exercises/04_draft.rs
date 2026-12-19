fn main() {
    let published = std::env::args().nth(1).expect("需要制度身份");
    let mut draft = published.clone();
    draft.push_str("/v2");
    println!("已发布：{published}");
    println!("草稿：{draft}");
}
