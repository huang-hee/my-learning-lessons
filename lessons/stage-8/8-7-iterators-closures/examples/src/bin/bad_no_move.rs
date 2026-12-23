fn scope_matcher(scope: String) -> impl Fn(&str) -> bool {
    |candidate| candidate == scope
}

fn main() {
    let matches_scope = scope_matcher(String::from("travel/expense-policy@2"));
    println!("{}", matches_scope("travel/expense-policy@2"));
}
