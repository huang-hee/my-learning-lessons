fn main() {
    let input = std::env::args().nth(1).expect("需要库名和文档名");
    let slash = input.find('/').expect("库名和文档名之间需要斜杠");
    let document = &input[slash + 1..];
    println!("文档：{document}");
}
