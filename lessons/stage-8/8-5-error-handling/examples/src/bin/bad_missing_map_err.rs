use std::num::ParseIntError;

#[derive(Debug)]
pub enum InputError {
    NightsNumber(ParseIntError),
}

pub fn parse_nights(text: &str) -> Result<u32, InputError> {
    let nights = text.parse::<u32>()?;
    Ok(nights)
}

fn main() {
    println!("{:?}", parse_nights("两晚"));
    println!(
        "{:?}",
        "两晚".parse::<u32>().map_err(InputError::NightsNumber)
    );
}
