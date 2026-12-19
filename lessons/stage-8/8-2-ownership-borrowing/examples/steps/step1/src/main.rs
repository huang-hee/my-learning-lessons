use ownership_borrowing::{FINANCE_POLICY, TRAVEL_POLICY};

fn main() {
    println!("第 1 幕：移动把原来的所有权交给另一个绑定");
    let original = String::from(TRAVEL_POLICY);
    let owner = original;
    println!("接手的身份：{owner}");

    println!("第 2 幕：借用原来的字符串，无需复制它");
    let mut identity = String::from(TRAVEL_POLICY);
    let view = &identity;
    println!("更新前：{view}");
    let editor = &mut identity;
    editor.push_str("/v2");
    println!("更新后：{identity}");

    println!("第 3 幕：用切片同时读库名和文档名");
    let other = String::from(FINANCE_POLICY);
    let slash = other.find('/').expect("身份包含斜杠");
    let library = &other[..slash];
    let document = &other[slash + 1..];
    println!("库名：{library}，文档：{document}");
}
