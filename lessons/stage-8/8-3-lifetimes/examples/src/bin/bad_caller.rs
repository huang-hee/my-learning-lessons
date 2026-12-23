fn choose_record<'a>(primary: &'a str, fallback: &'a str) -> &'a str {
    if primary.is_empty() {
        fallback
    } else {
        primary
    }
}

fn main() {
    let primary = String::from("travel/expense-policy@v2");
    let chosen = {
        let fallback = String::from("finance/expense-policy@v2");
        choose_record(&primary, &fallback)
    };
    println!("{chosen}");
}
