/// 编译进来的制度库，由特性决定。
pub fn libraries() -> Vec<&'static str> {
    vec![
        #[cfg(feature = "travel")]
        "travel",
        #[cfg(feature = "finance")]
        "finance",
    ]
}
