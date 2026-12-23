use expense_cli::nightly_limit;

fn main() {
    #[cfg(feature = "json")]
    if std::env::args().nth(1).as_deref() == Some("--json") {
        return print_json();
    }

    print_limit("travel", "expense-policy", 1);
    print_limit("travel", "expense-policy", 2);
    print_limit("finance", "expense-policy", 1);

    #[cfg(feature = "details")]
    if let Some(detail) = policy_core::explain_limit("travel", "expense-policy", 2) {
        println!("{detail}");
    }
}

#[cfg(feature = "json")]
fn print_json() {
    let policies = [("travel", 1), ("travel", 2), ("finance", 1)];
    let rows = policies.map(|(library, version)| {
        serde_json::json!({
            "library": library,
            "document": "expense-policy",
            "version": version,
            "nightly_limit": nightly_limit(library, "expense-policy", version),
        })
    });
    println!("{}", serde_json::json!(rows));
}

fn print_limit(library: &str, document: &str, version: u32) {
    match nightly_limit(library, document, version) {
        Some(limit) => println!("{library}/{document} v{version}：{limit} 元/晚"),
        None => println!("{library}/{document} v{version}：未找到制度"),
    }
}
