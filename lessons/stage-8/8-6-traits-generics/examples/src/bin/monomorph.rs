use std::any::type_name;

fn show<T>(_value: T) -> &'static str {
    type_name::<T>()
}

fn main() {
    println!("{} {} {}", show(650), show("travel"), show(String::new()));

    let number: fn(u32) -> &'static str = show::<u32>;
    let text: fn(String) -> &'static str = show::<String>;
    println!("两份代码：{}", number as usize != text as usize);
}
