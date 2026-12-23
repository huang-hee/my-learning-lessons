fn find<'a>(versions: &'a [String], wanted: &str) -> Option<&'a String> {
    versions.iter().find(|version| *version == wanted)
}

fn main() {
    let mut versions = vec![String::from("v1"), String::from("v2")];
    if let Some(found) = find(&versions, "v1") {
        versions.push(String::from("v3"));
        println!("{found} 有 {} 个字节", found.len());
    }
}
