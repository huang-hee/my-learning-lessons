#[path = "../solution/src/lib.rs"]
mod rules;
pub use rules::Policy;

fn main() {
    let compact = policy_rows![
        ("travel", "v1") => 500,
        ("travel", "v2") => 650,
        ("finance", "v1") => 500,
    ];
    let explicit = vec![
        Policy::new("travel", "v1", 500),
        Policy::new("travel", "v2", 650),
        Policy::new("finance", "v1", 500),
    ];
    assert_eq!(compact, explicit);
    println!("宏调用与显式构造得到相同的 {} 条规则", compact.len());
}
