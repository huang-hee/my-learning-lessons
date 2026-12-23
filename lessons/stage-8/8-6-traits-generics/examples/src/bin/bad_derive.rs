#[derive(Debug, PartialEq, Eq)]
struct Claim {
    amount: f64,
}

fn main() {
    println!("{:?}", Claim { amount: 1.5 });
}
