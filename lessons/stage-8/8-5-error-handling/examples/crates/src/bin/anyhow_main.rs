use std::fs;

use anyhow::{Context, Result, ensure};

fn read_limit(path: &str) -> Result<u32> {
    let text = fs::read_to_string(path).with_context(|| format!("无法读取制度文件 {path}"))?;
    let limit = text
        .trim()
        .parse::<u32>()
        .with_context(|| format!("{path} 里的每晚额度不是整数"))?;
    ensure!(limit > 0, "{path} 里的每晚额度是 0");
    Ok(limit)
}

fn main() -> Result<()> {
    let path = std::env::args().nth(1).context("请给出制度文件的路径")?;
    let limit = read_limit(&path)?;
    println!("每晚 {limit}");
    Ok(())
}
