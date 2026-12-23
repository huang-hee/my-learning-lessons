fn add_marks(identity: &mut String) {
    let version_editor = &mut *identity;
    version_editor.push_str("/v2");
    let review_editor = &mut *identity;
    review_editor.push_str("/复核");
}

fn main() {
    let mut input = std::env::args().nth(1).expect("需要制度身份");
    add_marks(&mut input);
    println!("更新：{input}");
}
