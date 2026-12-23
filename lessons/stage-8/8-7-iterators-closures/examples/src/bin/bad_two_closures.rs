fn main() {
    let (travel, finance) = (String::from("travel/"), String::from("finance/"));
    let rules = vec![
        move |scope: &str| scope.starts_with(&travel),
        move |scope: &str| scope.starts_with(&finance),
    ];
    println!("{}", rules.len());
}
