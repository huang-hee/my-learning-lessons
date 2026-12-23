fn add(identity: &mut String, part: &str) {
    identity.push_str(part);
}

fn main() {
    let mut identity = String::from("travel");
    let editor = &mut identity;
    let other = editor;
    add(other, "/v2");
    add(editor, "/复核");
}
