fn archive(identity: String) {
    println!("归档 {identity}");
}

fn main() {
    let identity = String::from("travel/expense-policy");
    archive(identity);
    println!("刚归档的是 {identity}");
}
