fn main() {
    let mut seen = 0;
    let record = || seen += 1;
    record();
    record();
    println!("{seen}");
}
