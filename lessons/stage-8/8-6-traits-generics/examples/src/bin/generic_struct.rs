use std::fmt::Display;

struct Labeled<T> {
    label: String,
    value: T,
}

impl<T> Labeled<T> {
    fn new(label: &str, value: T) -> Self {
        Self {
            label: label.to_owned(),
            value,
        }
    }

    fn into_value(self) -> T {
        self.value
    }
}

impl<T: Display> Labeled<T> {
    fn line(&self) -> String {
        format!("{}：{}", self.label, self.value)
    }
}

impl Labeled<u32> {
    fn doubled(&self) -> u32 {
        self.value * 2
    }
}

struct Draft;

fn main() {
    let limit = Labeled::new("每晚上限", 650);
    println!("{}，两晚 {}", limit.line(), limit.doubled());

    let draft = Labeled::new("草稿", Draft);
    let _draft: Draft = draft.into_value();
    println!("Draft 不能打印，也能放进 Labeled");
}
