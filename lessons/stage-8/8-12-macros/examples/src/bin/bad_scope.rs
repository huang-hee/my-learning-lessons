fn main() {
    println!("{}", nightly_limit!());

    macro_rules! nightly_limit {
        () => {
            500
        };
    }
}
