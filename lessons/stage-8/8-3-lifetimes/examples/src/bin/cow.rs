use std::borrow::Cow;

fn normalized(record: &str) -> Cow<'_, str> {
    if record.contains('＠') {
        Cow::Owned(record.replace('＠', "@"))
    } else {
        Cow::Borrowed(record)
    }
}

fn main() {
    for record in ["travel/expense-policy@v2", "差旅/住宿标准＠v2"] {
        let text = normalized(record);
        let kind = match &text {
            Cow::Borrowed(_) => "借用",
            Cow::Owned(_) => "新建",
        };
        println!("{kind}：{text}");
    }
}
