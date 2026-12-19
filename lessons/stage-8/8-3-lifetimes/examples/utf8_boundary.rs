fn main() {
    let record = "差旅/住宿标准@修订二";
    println!("第一个字节后的片段：{:?}", record.get(1..));

    if let Some((library, rest)) = record.split_once('/') {
        println!("按分隔符切：{library} | {rest}");
    }
}
