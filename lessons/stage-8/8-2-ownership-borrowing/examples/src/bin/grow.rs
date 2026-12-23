fn main() {
    let mut versions = vec!["v1"];
    for next in ["v2", "v3", "v4", "v5"] {
        let before = versions.as_ptr();
        versions.push(next);
        let moved = versions.as_ptr() != before;
        println!(
            "放进 {next}：容量 {}，换了地方 {moved}",
            versions.capacity()
        );
    }
}
