fn main() {
    let mut versions = vec!["v1", "draft", "draft", "v2"];
    for (index, version) in versions.iter().enumerate() {
        if *version == "draft" {
            versions.remove(index);
        }
    }
    println!("{versions:?}");
}
