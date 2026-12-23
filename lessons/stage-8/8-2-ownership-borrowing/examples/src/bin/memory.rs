fn main() {
    let original = String::from("travel");
    println!("头 {} 字节", size_of_val(&original));
    println!("长 {} 容量 {}", original.len(), original.capacity());
    let before = original.as_ptr();

    let owner = original;
    println!("移动后内容还在原处：{}", owner.as_ptr() == before);

    let copy = owner.clone();
    println!("clone 后内容在原处：{}", copy.as_ptr() == before);
}
