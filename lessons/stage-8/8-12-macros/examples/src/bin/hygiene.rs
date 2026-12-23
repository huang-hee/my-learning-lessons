macro_rules! with_fee {
    ($amount:expr) => {{
        let fee = 10;
        $amount + fee
    }};
}

macro_rules! declare {
    ($name:ident) => {
        let $name = 650;
    };
}

fn main() {
    let fee = 500;
    println!("{}", with_fee!(fee));

    declare!(limit);
    println!("{limit}");
}
