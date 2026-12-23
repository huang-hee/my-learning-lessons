use std::ops::Range;

struct Page {
    text: String,
    title: Range<usize>,
}

impl Page {
    fn new(text: String) -> Page {
        let end = text.find('\n').unwrap_or(text.len());
        Page {
            text,
            title: 0..end,
        }
    }

    fn title(&self) -> &str {
        &self.text[self.title.clone()]
    }
}

fn load() -> Page {
    Page::new(String::from("住宿标准\n每晚 650 元"))
}

fn main() {
    let page = load();
    println!("标题 {}，全文 {} 个字节", page.title(), page.text.len());
}
