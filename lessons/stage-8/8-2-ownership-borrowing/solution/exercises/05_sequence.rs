fn main() {
    let mut input = std::env::args().nth(1).expect("需要制度身份");
    let version_editor = &mut input;
    version_editor.push_str("/v2");
    let review_editor = &mut input;
    review_editor.push_str("/复核");
    println!("更新：{input}");
}
