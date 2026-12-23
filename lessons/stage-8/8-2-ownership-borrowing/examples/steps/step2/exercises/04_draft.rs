fn make_draft(published: String) -> String {
    let mut draft = published;
    draft.push_str("/v2");
    draft
}

fn main() {
    let published = std::env::args().nth(1).expect("需要制度身份");
    let draft = make_draft(published.clone());
    println!("已发布：{published}");
    println!("草稿：{draft}");
}
