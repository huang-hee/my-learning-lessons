macro_rules! amount {
    ($name:ident, $inner:ty) => {
        #[derive(Debug, Clone, Copy, PartialEq)]
        struct $name($inner);

        impl From<$inner> for $name {
            fn from(value: $inner) -> Self {
                Self(value)
            }
        }
    };
}

amount!(NightlyLimit, u32);
amount!(ExchangeRate, f64);

fn main() {
    println!("{:?}", NightlyLimit::from(650));
    println!("{:?}", ExchangeRate::from(7.1));
}
