macro_rules! column {
    ($kind:ty) => {
        stringify!($kind)
    };
    ($($rest:tt)*) => {
        "其他写法"
    };
}

fn main() {
    println!("{}", column!(Vec<u32>));
    println!("{}", column!(650));
    println!("{}", column!(Vec<));
}
