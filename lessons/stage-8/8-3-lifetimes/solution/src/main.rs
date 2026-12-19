use policy_lifetimes::{parse_policy, select_policy};

fn main() {
    println!("第 1 幕 · 解析制度身份");
    let old = String::from("travel/expense-policy@v1");
    let current = String::from("travel/expense-policy@v2");
    let same_name = String::from("finance/expense-policy@v2");
    for record in [&old, &current, &same_name] {
        if let Some(policy) = parse_policy(record) {
            println!("{}/{}/{}", policy.library, policy.document, policy.version);
        } else {
            println!("无法解析 {record}");
        }
    }

    println!("第 2 幕 · 空白和中文");
    if let Some(policy) = parse_policy(" 差旅 / 住宿标准 @ 版本二 ") {
        println!("{}/{}/{}", policy.library, policy.document, policy.version);
    }
    println!(
        "拒绝空版本：{}",
        parse_policy("travel/expense-policy@ ").is_none()
    );

    println!("第 3 幕 · 短命的库名筛选");
    let selected = {
        let expected_library = String::from("travel");
        select_policy(&current, &expected_library)
    };
    println!(
        "筛选字符串已释放，所选版本：{}",
        selected.map_or("无结果", |p| p.version)
    );
    println!(
        "同名财务制度被筛掉：{}",
        select_policy(&same_name, "travel").is_none()
    );
}
