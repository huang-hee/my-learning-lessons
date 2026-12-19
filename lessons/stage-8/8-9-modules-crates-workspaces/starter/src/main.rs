use expense_cli::nightly_limit;

fn main() {
    print_limit("travel", "expense-policy", 1);
    print_limit("travel", "expense-policy", 2);
    print_limit("finance", "expense-policy", 1);
}

fn print_limit(library: &str, document: &str, version: u32) {
    match nightly_limit(library, document, version) {
        Some(limit) => println!("{library}/{document} v{version}：{limit} 元/晚"),
        None => println!("{library}/{document} v{version}：未找到制度"),
    }
}
