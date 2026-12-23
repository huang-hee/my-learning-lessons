use std::error::Error;
use std::fs;

fn main() -> Result<(), Box<dyn Error>> {
    let path = std::env::args().nth(1).ok_or("请给出制度文件的路径")?;
    let text = fs::read_to_string(path)?;
    let limit = text.trim().parse::<u32>()?;
    println!("每晚 {limit}");
    Ok(())
}
