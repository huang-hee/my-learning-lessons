fn nights(count: u32) -> String {
    match count {
        0 => "至少住一晚".to_owned(),
        1 | 2 => format!("{count} 晚，直接核对"),
        short @ 3..=7 => format!("{short} 晚，要写明事由"),
        long @ 8.. => format!("{long} 晚，按长住处理"),
    }
}

fn command(args: &[&str]) -> String {
    match args {
        [] => "没有参数，运行演示".to_owned(),
        ["list"] => "列出制度".to_owned(),
        ["show", policy] => format!("查看 {policy}"),
        ["check", policy, amounts @ ..] => format!("核对 {policy}，共 {} 笔", amounts.len()),
        [first, .., last] => format!("不认识 {first}，最后一个是 {last}"),
        [other] => format!("不认识 {other}"),
    }
}

fn main() {
    for count in [0, 2, 5, 30] {
        println!("{}", nights(count));
    }
    println!("--");
    println!("{}", command(&[]));
    println!("{}", command(&["list"]));
    println!("{}", command(&["show", "travel@v2"]));
    println!("{}", command(&["check", "travel@v2", "1100", "1300"]));
    println!("{}", command(&["remove", "travel@v2", "now"]));
    println!("{}", command(&["remove"]));
    println!("--");
    let grade = 'B';
    println!("{}", matches!(grade, 'A' | 'B'));
    println!("{}", matches!(Some(650), Some(limit) if limit > 1000));
}
