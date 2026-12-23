#[derive(Debug, Clone, Copy)]
struct Limit {
    nightly: u32,
    nights: u32,
}

fn main() {
    let v1 = 500;
    let v2 = v1;
    println!("{v1} {v2}");

    let limit = Limit {
        nightly: 650,
        nights: 2,
    };
    let mut changed = limit;
    changed.nights = 3;
    println!("{limit:?}");
    println!("{changed:?} 合计 {}", changed.nightly * changed.nights);

    let text = String::from("travel");
    let view = &text;
    let same_view = view;
    println!("{view} {same_view}");
}
