fn main() {
    let versions = vec![String::from("v1"), String::from("v2")];
    for version in versions {
        println!("{version}");
    }
    println!("一共 {} 个", versions.len());
}
