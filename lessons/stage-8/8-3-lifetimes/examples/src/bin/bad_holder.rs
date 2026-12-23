struct PolicyRef<'a> {
    library: &'a str,
}

fn main() {
    let policy = {
        let record = String::from("travel/expense-policy@v2");
        PolicyRef {
            library: &record[..6],
        }
    };
    println!("{}", policy.library);
}
