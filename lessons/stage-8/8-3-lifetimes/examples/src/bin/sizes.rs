struct PolicyRef<'a> {
    library: &'a str,
    document: &'a str,
    version: &'a str,
}

fn main() {
    let record = String::from("travel/expense-policy@v2");
    let policy = PolicyRef {
        library: &record[..6],
        document: &record[7..21],
        version: &record[22..],
    };
    println!("{} {} {}", policy.library, policy.document, policy.version);
    println!("PolicyRef 占 {} 字节", size_of_val(&policy));

    let start = record.as_ptr() as usize;
    for field in [policy.library, policy.document, policy.version] {
        println!(
            "从第 {} 个字节开始，长 {}",
            field.as_ptr() as usize - start,
            field.len()
        );
    }
}
