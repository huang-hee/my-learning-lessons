use std::fmt::Display;

fn announce<'a, T: Display>(record: &'a str, note: T) -> &'a str {
    println!("{note}：{record}");
    record
}

fn keep<T: Display + 'static>(value: T) {
    println!("可以一直留着：{value}");
}

struct Marked<'a, T: Display> {
    record: &'a str,
    mark: T,
}

fn main() {
    let record = String::from("travel/expense-policy@v2");
    let returned = {
        let note = String::from("核对");
        announce(&record, &note)
    };
    println!("备注已经释放：{returned}");

    keep(String::from("自己拥有的文本"));
    keep("写在源码里的文本");
    keep(650);

    let marked = Marked {
        record: &record,
        mark: 2,
    };
    println!("{} 标记 {}", marked.record, marked.mark);
}
