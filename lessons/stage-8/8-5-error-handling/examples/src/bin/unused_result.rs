use std::fs;

fn main() {
    fs::remove_file("没有这份草稿.txt");
    println!("草稿已删除");
}
