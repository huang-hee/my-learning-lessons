fn main() {
    let mut amounts = [680, 720, 810].into_iter().map(|amount| {
        println!("转换 {amount}");
        amount - 650
    });

    println!("已建管道");
    println!("第一次：{:?}", amounts.next());
    let rest: Vec<_> = amounts.take(1).collect();
    println!("剩下最多取一项：{rest:?}");
}
