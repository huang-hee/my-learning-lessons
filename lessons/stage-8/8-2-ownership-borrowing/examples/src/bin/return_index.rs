fn position(versions: &[String], wanted: &str) -> Option<usize> {
    versions.iter().position(|version| version == wanted)
}

fn main() {
    let mut versions = vec![String::from("v1"), String::from("v2")];
    if let Some(index) = position(&versions, "v1") {
        versions.push(String::from("v3"));
        versions[index].push_str("-旧版");
    }
    println!("{versions:?}");
}
