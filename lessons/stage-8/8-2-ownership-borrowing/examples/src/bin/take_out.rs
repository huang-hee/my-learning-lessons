struct Editor {
    text: String,
}

impl Editor {
    fn submit(&mut self) -> String {
        std::mem::take(&mut self.text)
    }
}

fn main() {
    let mut versions = vec![String::from("v1"), String::from("v2")];

    let first = &versions[0];
    println!("借用：{first}");

    let first = versions[0].clone();
    println!("复制：{first}");

    let first = versions.remove(0);
    println!("取走：{first}，剩下 {versions:?}");

    let mut editor = Editor {
        text: String::from("住宿标准"),
    };
    let sent = editor.submit();
    println!("提交 {sent:?}，编辑框 {:?}", editor.text);
}
