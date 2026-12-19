use {{rustCrateName}}::greet;

#[test]
fn greet_includes_name() {
    for (name, expected) in [("小明", "你好，小明"), ("小红", "你好，小红")] {
        let actual = greet(name);
        if actual != expected {
            panic!("greet 应该把名字放进问候语里\n期望：{expected}\n实际：{actual}");
        }
    }
}
