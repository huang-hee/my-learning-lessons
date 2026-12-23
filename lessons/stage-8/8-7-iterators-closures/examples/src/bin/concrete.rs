use std::any::type_name_of_val;

fn main() {
    let lines = ["680", "unknown", "720", "810"];
    let amounts = lines
        .iter()
        .map(|line| line.parse::<u32>().unwrap_or(0))
        .filter(|amount| *amount > 0)
        .take(2);

    println!("{}", type_name_of_val(&amounts));
    println!("占 {} 字节", size_of_val(&amounts));
    println!("{:?}", amounts.collect::<Vec<_>>());
}
