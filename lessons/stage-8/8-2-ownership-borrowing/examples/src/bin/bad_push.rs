fn main() {
    let mut versions = vec![String::from("v1")];
    let first = &versions[0];
    versions.push(String::from("v2"));
    println!("{first}");
}
