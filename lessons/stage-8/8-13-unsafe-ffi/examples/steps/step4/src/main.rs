use policy_native::lookup_limit;

fn main() {
    for key in [
        "travel/expense-policy@v1",
        "travel/expense-policy@v2",
        "finance/expense-policy@v2",
    ] {
        match lookup_limit(key.as_bytes()) {
            Ok(limit) => println!("{key} => {limit} 元/晚"),
            Err(error) => println!("{key} => {error:?}"),
        }
    }
}
