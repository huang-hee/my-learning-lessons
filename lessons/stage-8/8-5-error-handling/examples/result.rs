use std::num::ParseIntError;

fn nights_with_match(text: &str) -> Result<u32, ParseIntError> {
    let nights = match text.parse::<u32>() {
        Ok(value) => value,
        Err(error) => return Err(error),
    };
    Ok(nights)
}

fn nights_with_question(text: &str) -> Result<u32, ParseIntError> {
    let nights = text.parse::<u32>()?;
    Ok(nights)
}

fn main() {
    for text in ["2", "两晚"] {
        println!("match {text:?} -> {:?}", nights_with_match(text));
        println!("?     {text:?} -> {:?}", nights_with_question(text));
    }
}
