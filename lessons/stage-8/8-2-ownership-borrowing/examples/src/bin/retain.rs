fn main() {
    let mut versions = vec!["v1", "draft", "draft", "v2"];
    versions.retain(|version| *version != "draft");
    println!("{versions:?}");
}
