fn main() {
    let library: &str = "travel";
    let mut identity: String = String::from(library);
    identity.push_str("/expense-policy");
    println!("{identity}");

    let view: &str = identity.as_str();
    println!("{} 个字节", view.len());

    let city = "上海";
    println!(
        "{city}：{} 个字节，{} 个字符",
        city.len(),
        city.chars().count()
    );

    println!("{}", "travel" == String::from("travel"));
    println!("{}", format!("{library}@v2"));
}
