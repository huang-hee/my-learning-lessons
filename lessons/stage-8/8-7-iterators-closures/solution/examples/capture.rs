fn main() {
    let scope = String::from("travel/expense-policy@2");
    let borrows_scope = |candidate: &str| candidate == scope;
    println!("借用匹配：{}", borrows_scope("travel/expense-policy@2"));
    println!("外面仍可读：{scope}");

    let mut seen = 0;
    let mut record = || {
        seen += 1;
        seen
    };
    println!("累计：{}、{}", record(), record());

    let owns_scope = move |candidate: &str| candidate == scope;
    println!(
        "捕获所有权：{}、{}",
        owns_scope("travel/expense-policy@2"),
        owns_scope("finance/expense-policy@2")
    );

    let receipt = String::from("差旅告警回执");
    let into_receipt = move || receipt;
    println!("取走：{}", into_receipt());
}
