fn add(identity: &mut String, part: &str) {
    identity.push_str(part);
}

fn main() {
    let mut identity = String::from("travel");
    let editor = &mut identity;
    add(editor, "/expense-policy");
    add(editor, "/v2");

    let inner = &mut *editor;
    inner.push_str("/复核");
    editor.push('!');
    println!("{identity}");
}
