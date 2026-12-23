use std::mem::size_of;

fn main() {
    println!(
        "u32 {} 字节，f64 {} 字节",
        size_of::<u32>(),
        size_of::<f64>()
    );
    println!(
        "char {} 字节，bool {} 字节",
        size_of::<char>(),
        size_of::<bool>()
    );
    println!("[u32; 3] {} 字节", size_of::<[u32; 3]>());
    println!("&str {} 字节", size_of::<&str>());
    println!("String {} 字节", size_of::<String>());
    println!("Vec<u32> {} 字节", size_of::<Vec<u32>>());

    let mut amounts: Vec<u32> = Vec::new();
    println!("空的 Vec：len {} cap {}", amounts.len(), amounts.capacity());
    amounts.push(300);
    amounts.push(800);
    println!("放进两个：len {} cap {}", amounts.len(), amounts.capacity());
}
