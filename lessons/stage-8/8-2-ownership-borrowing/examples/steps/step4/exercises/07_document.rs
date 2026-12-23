fn document(identity: &str) -> &str {
    let slash = identity.find('/').expect("库名和文档名之间需要斜杠");
    &identity[slash + 1..]
}

fn main() {
    let input = std::env::args().nth(1).expect("需要库名和文档名");
    println!("文档：{}", document(&input));
}
