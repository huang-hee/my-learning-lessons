use std::error::Error;
use std::fs;
use std::io;
use std::num::ParseIntError;

fn read_limit(path: &str) -> Result<u32, Box<dyn Error>> {
    let text = fs::read_to_string(path)?;
    Ok(text.trim().parse::<u32>()?)
}

fn main() {
    for path in ["没有这个文件.txt", "Cargo.toml"] {
        let Err(error) = read_limit(path) else {
            continue;
        };
        if error.is::<io::Error>() {
            println!("{path} 读不到：{error}");
        } else if let Some(number) = error.downcast_ref::<ParseIntError>() {
            println!("{path} 不是数字：{:?}", number.kind());
        }
    }
}
