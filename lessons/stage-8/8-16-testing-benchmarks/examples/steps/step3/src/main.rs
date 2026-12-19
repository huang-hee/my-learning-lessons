use policy_lookup::{
    Catalog, Key, SAMPLE, TRAVEL_V1, TRAVEL_V2, check_lookup, find_linear, workload,
};

fn main() -> Result<(), policy_lookup::Mismatch> {
    let catalog = Catalog::new(&SAMPLE);
    println!("第 1 幕 · 查找 travel/expense-policy");
    for key in [TRAVEL_V1, TRAVEL_V2] {
        println!("v{} 每晚 {:?} 元", key.version, catalog.find(key).limit);
    }
    check_lookup(|rules, key| Catalog::new(rules).find(key).limit)?;
    println!("第 2 幕 · 对照查询结果");
    let rules = workload(4096);
    let catalog = Catalog::new(&rules);
    let key = Key {
        version: 1,
        ..TRAVEL_V1
    };
    let before = find_linear(&rules, key);
    let after = catalog.find(key);
    assert_eq!(before.limit, after.limit);
    println!("v{} 每晚 {:?} 元", key.version, after.limit);
    println!("键比较次数：{} → {}", before.comparisons, after.comparisons);
    Ok(())
}
