use std::collections::HashMap;

fn main() {
    let mut rates = HashMap::from([("travel/expense-policy@v2", 650)]);
    let load = || {
        println!("不必要的加载");
        700
    };
    let rate = rates.entry("travel/expense-policy@v2").or_insert(load());
    println!("命中额度：{rate}");
}
