fn main() {
    let mut identity = String::from("travel");
    let first = &mut identity;
    let second = &mut identity;
    first.push_str("/v2");
    second.push_str("/复核");
}
