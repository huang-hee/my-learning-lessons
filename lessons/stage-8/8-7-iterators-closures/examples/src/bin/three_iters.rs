use std::any::type_name_of_val;

fn main() {
    let mut limits: Vec<u32> = vec![500, 650];
    for limit in limits.iter() {
        println!("iter 给的是 {}：{limit}", type_name_of_val(&limit));
    }
    for limit in limits.iter_mut() {
        println!("iter_mut 给的是 {}", type_name_of_val(&limit));
        *limit += 50;
    }
    println!("改过之后：{limits:?}");

    let scopes = vec![
        String::from("travel/expense-policy@2"),
        String::from("finance/expense-policy@2"),
    ];
    let address = scopes[0].as_ptr();
    let mut kept = Vec::new();
    for scope in scopes.into_iter() {
        println!("into_iter 给的是 {}", type_name_of_val(&scope));
        kept.push(scope);
    }
    println!("文本没有复制：{}", kept[0].as_ptr() == address);
}
