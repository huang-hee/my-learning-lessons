fn normalized(record: &str) -> &str {
    record.trim()
}

fn main() {
    let view;
    {
        let record = String::from(" travel/expense-policy@v2 ");
        view = normalized(&record);
    }
    println!("{view}");
}
