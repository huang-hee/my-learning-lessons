macro_rules! count {
    () => { 0 };
    ($first:tt $($rest:tt)*) => { 1 + count!($($rest)*) };
}

fn main() {
    const LIBRARIES: usize = count!(travel finance legal);
    println!("{LIBRARIES}");
}
