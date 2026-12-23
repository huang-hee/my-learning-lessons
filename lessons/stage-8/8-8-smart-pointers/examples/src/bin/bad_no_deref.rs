struct Tracked<T> {
    value: Box<T>,
}

fn main() {
    let rate = Tracked {
        value: Box::new(650),
    };
    println!("{}", rate.value);
    println!("{}", *rate * 2);
}
