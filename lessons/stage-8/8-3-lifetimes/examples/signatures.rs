fn document(record: &str) -> Option<&str> {
    let (_, rest) = record.split_once('/')?;
    let (document, _) = rest.split_once('@')?;
    Some(document)
}

fn record_if_library<'a>(record: &'a str, filter: &str) -> Option<&'a str> {
    let (library, _) = record.split_once('/')?;
    if library == filter {
        Some(record)
    } else {
        None
    }
}

fn choose_record<'a>(primary: &'a str, fallback: &'a str) -> &'a str {
    if primary.is_empty() {
        fallback
    } else {
        primary
    }
}

fn main() {
    let record = String::from("travel/expense-policy@v2");
    let selected = {
        let filter = String::from("travel");
        record_if_library(&record, &filter)
    };
    if let Some(selected) = selected {
        println!("筛选字符串释放之后：{selected}");
    }

    let fallback = String::from("finance/expense-policy@v2");
    let chosen = choose_record("", &fallback);
    println!("取回备用标识：{chosen}");
    println!("标识中的文档名：{}", document(chosen).unwrap_or("无"));
}
