fn main() {
    let nights = 2;

    let share = {
        let total = 5;
        total / nights
    };
    println!("块交出的值：{share}");

    let label = if nights > 1 { "多晚" } else { "单晚" };
    println!("if 交出的值：{label}");

    let nothing = {
        nights + 1;
    };
    println!("末尾有分号：{nothing:?}");
}
