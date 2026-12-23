use policy_macros::{Policy, policy_rows};

fn main() {
    println!("第 1 幕：生成制度清单");
    let policies = policy_rows![
        ("travel", "v1") => 500,
        ("travel", "v2") => 650,
        ("finance", "v1") => 500,
    ];
    println!("清单有 {} 条", policies.len());
    for policy in &policies {
        println!(
            "{}/{}@{}：每晚 {} 元",
            policy.library, policy.document, policy.version, policy.nightly_limit
        );
    }

    println!("第 2 幕：比较制度并排查字段");
    let travel = Policy::new("travel", "v1", 500);
    let finance = Policy::new("finance", "v1", 500);
    println!("两条规则相等：{}", travel == finance);
    println!("{travel:?}");

    println!("第 3 幕：字段名做表头");
    println!("{}", Policy::field_names().join(","));
}
