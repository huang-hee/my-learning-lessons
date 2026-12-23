macro_rules! takes {
    (expr $x:expr) => {
        concat!("expr    ", stringify!($x))
    };
    (ident $x:ident) => {
        concat!("ident   ", stringify!($x))
    };
    (ty $x:ty) => {
        concat!("ty      ", stringify!($x))
    };
    (literal $x:literal) => {
        concat!("literal ", stringify!($x))
    };
    (pat $x:pat) => {
        concat!("pat     ", stringify!($x))
    };
    (tt $x:tt) => {
        concat!("tt      ", stringify!($x))
    };
    (block $x:block) => {
        concat!("block   ", stringify!($x))
    };
}

fn main() {
    println!("{}", takes!(expr base + 150));
    println!("{}", takes!(ident nightly_limit));
    println!("{}", takes!(ty Vec<Option<u32>>));
    println!("{}", takes!(literal "travel"));
    println!("{}", takes!(pat Some(1..=500)));
    println!("{}", takes!(tt(a, b + 1)));
    println!("{}", takes!(block { 500 + 150 }));
}
