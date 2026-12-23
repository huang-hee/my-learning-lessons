use std::ops::Deref;

struct Tracked<T> {
    name: &'static str,
    value: Box<T>,
}

impl<T> Deref for Tracked<T> {
    type Target = T;

    fn deref(&self) -> &T {
        &self.value
    }
}

impl<T> Drop for Tracked<T> {
    fn drop(&mut self) {
        println!("释放 {}", self.name);
    }
}

fn print_scope(scope: &str) {
    println!("核对 {scope}");
}

fn main() {
    let rate = Tracked {
        name: "额度",
        value: Box::new(650),
    };
    let scope = Tracked {
        name: "身份",
        value: Box::new(String::from("travel@v2")),
    };

    println!("两晚 {} 元", *rate * 2);
    println!("身份 {} 字节", scope.len());
    print_scope(&scope);
    println!("main 到末尾");
}
