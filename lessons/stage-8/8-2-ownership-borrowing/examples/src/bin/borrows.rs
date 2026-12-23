fn main() {
    let mut identity = String::from("travel/expense-policy");

    let one = &identity;
    let two = &identity;
    println!("{one} {two}");

    let editor = &mut identity;
    editor.push_str("/v2");
    println!("{identity}");
}
