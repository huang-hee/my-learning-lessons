fn main() {
    let library = "travel";
    let limit = 650;
    println!("{library} {limit}");
    println!("{} {}", library, limit * 2);
    println!("{library:?} {:?}", Some(limit));
    println!("[{limit:>6}] [{limit:06}] [{library:<10}]");
    println!("{:.2} {:x} {{}}", 2.0 / 3.0, 255);

    let line = format!("{library}@{limit}");
    println!("{line}");
    eprintln!("这一行去了标准错误");
}
