struct Page<'a> {
    text: String,
    title: &'a str,
}

fn main() {
    let text = String::from("住宿标准\n每晚 650 元");
    let title = &text[..12];
    let page = Page { text, title };
    println!("{} {}", page.title, page.text.len());
}
