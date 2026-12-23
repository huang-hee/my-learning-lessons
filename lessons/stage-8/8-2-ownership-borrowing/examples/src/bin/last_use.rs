fn main() {
    let mut identity = String::from("travel");
    let view = &identity;
    println!("修改前 {view}");
    identity.push_str("/v2");
    println!("修改后 {identity}");
}
