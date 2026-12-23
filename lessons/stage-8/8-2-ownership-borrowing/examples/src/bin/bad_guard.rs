struct Editing<'a> {
    text: &'a mut String,
}

impl Drop for Editing<'_> {
    fn drop(&mut self) {
        println!("保存 {}", self.text);
    }
}

fn main() {
    let mut identity = String::from("travel");
    let editing = Editing {
        text: &mut identity,
    };
    editing.text.push_str("/v2");
    identity.push_str("/draft");
}
