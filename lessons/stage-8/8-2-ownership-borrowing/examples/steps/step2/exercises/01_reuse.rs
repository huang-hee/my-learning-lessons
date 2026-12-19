fn main() {
    let input = std::env::args().nth(1).expect("需要制度身份");
    let reader = &input;
    println!("第一次：{reader}");
    println!("第二次：{input}");
}
