struct Claim {
    amount: u32,
}

fn main() {
    let claim = Claim { amount: 1_100 };
    println!("{}", claim.amount);
    println!("{claim:?}");
}
