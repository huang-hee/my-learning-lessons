fn main() {
    let nights: u32 = 2;
    let taxable: bool = false;
    let grade: char = '甲';
    let ratio: f64 = 0.75;
    let note: &str = "差旅";
    let mut count = 1;
    count += 1;

    let share = {
        let total = 5;
        total / nights
    };
    println!("{note} {grade} {taxable} {ratio} {count} {share}");
}
