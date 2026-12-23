use lesson_8_10_threads_concurrency::{
    BatchError, Claim, Progress, check_claim, process, process_stream,
};

fn main() -> Result<(), BatchError> {
    let old = Claim {
        library: "travel",
        document: "expense-policy",
        version: 1,
        nightly_yuan: 540,
    };
    let current = Claim { version: 2, ..old };
    let finance = Claim {
        library: "finance",
        version: 1,
        nightly_yuan: 420,
        ..old
    };

    println!("第 1 幕 · 单条核对");
    println!("差旅 v1：{:?}", check_claim(&old));
    println!("差旅 v2：{:?}", check_claim(&current));

    println!("第 2 幕 · 批量核对");
    let results = process(&[old, current, finance], check_claim)?;
    for (index, result) in results.iter().enumerate() {
        println!("第 {} 条：{result:?}", index + 1);
    }

    println!("第 3 幕 · 边读边核对");
    let report =
        String::from("travel,1,480\ntravel,1,540\ntravel,2,540\nfinance,1,420\nlegal,1,300");
    let progress = Progress::default();
    let summary = process_stream(
        report.lines().filter_map(parse),
        &progress,
        check_claim,
        |_| {},
    )?;
    println!("通过 {} 条，未通过 {} 条", summary.passed, summary.failed);

    Ok(())
}

fn parse(line: &str) -> Option<Claim<'_>> {
    let mut fields = line.split(',');
    Some(Claim {
        library: fields.next()?,
        document: "expense-policy",
        version: fields.next()?.parse().ok()?,
        nightly_yuan: fields.next()?.parse().ok()?,
    })
}
