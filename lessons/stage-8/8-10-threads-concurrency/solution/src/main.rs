use lesson_8_10_threads_concurrency::{BatchError, Claim, check_claim, process};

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
        nightly_yuan: 450,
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

    Ok(())
}
