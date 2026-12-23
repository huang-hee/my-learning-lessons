macro_rules! amount {
    ($name:expr, $inner:ty) => {
        struct $name($inner);
    };
}

amount!(NightlyLimit, u32);

fn main() {}
