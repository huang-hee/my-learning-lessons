use std::collections::HashMap;
use std::num::ParseIntError;

fn main() {
    let rows = [("v1", 500), ("v2", 650)];
    let limits: Vec<u32> = rows.iter().map(|(_, limit)| *limit).collect();
    let text: String = rows.iter().map(|(version, _)| *version).collect();
    let by_version: HashMap<&str, u32> = rows.into_iter().collect();
    println!("{limits:?} {text:?} v2={}", by_version["v2"]);

    for lines in [vec!["680", "720"], vec!["680", "unknown", "720", "abc"]] {
        let mut read = 0;
        let strict: Result<Vec<u32>, ParseIntError> = lines
            .iter()
            .inspect(|_| read += 1)
            .map(|line| line.parse::<u32>())
            .collect();
        println!("遇错就停：{strict:?}，读了 {read} 行");

        let lenient: Vec<u32> = lines.iter().filter_map(|line| line.parse().ok()).collect();
        println!("跳过坏行：{lenient:?}");
    }
}
