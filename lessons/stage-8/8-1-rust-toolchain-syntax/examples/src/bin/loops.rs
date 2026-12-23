fn main() {
    let amounts = [300, 800, 450];

    let mut total = 0;
    for amount in amounts {
        total += amount;
    }
    println!("合计 {total}");

    for night in 1..=3 {
        println!("第 {night} 晚");
    }
    for (index, amount) in amounts.iter().enumerate() {
        println!("下标 {index}：{amount}");
    }

    let mut left = 1_500;
    let mut nights = 0;
    while left >= 650 {
        left -= 650;
        nights += 1;
    }
    println!("够住 {nights} 晚，剩 {left} 元");

    let mut candidate = 1;
    let enough = loop {
        if candidate * 650 >= 3_000 {
            break candidate;
        }
        candidate += 1;
    };
    println!("报 3000 元至少要住 {enough} 晚");
}
