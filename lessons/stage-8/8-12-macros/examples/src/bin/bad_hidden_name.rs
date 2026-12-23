macro_rules! declare_limit {
    () => {
        let limit = 650;
    };
}

fn main() {
    declare_limit!();
    println!("{limit}");
}
