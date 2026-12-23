fn library(identity: &str) -> &str {
    match identity.find('/') {
        Some(slash) => &identity[..slash],
        None => identity,
    }
}

fn main() {
    let identity = String::from("差旅/expense-policy");
    let slash = identity.find('/').unwrap();
    let document = &identity[slash + 1..];
    println!("斜杠在第 {slash} 个字节，文档名 {document}");

    let start = identity.as_ptr() as usize;
    let offset = document.as_ptr() as usize - start;
    println!("文档名从第 {offset} 个字节开始，长 {}", document.len());

    println!("{}", library(&identity));
    println!("{}", library("finance/tax"));
    println!("{}", library(document));

    let limits = [500, 650, 700];
    println!("{:?}", &limits[1..]);
}
