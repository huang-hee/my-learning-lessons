use std::num::ParseIntError;

pub enum InputError {
    NightsNumber(ParseIntError),
}

pub enum CheckError {
    Input(InputError),
}

impl From<ParseIntError> for InputError {
    fn from(error: ParseIntError) -> Self {
        Self::NightsNumber(error)
    }
}

impl From<InputError> for CheckError {
    fn from(error: InputError) -> Self {
        Self::Input(error)
    }
}

pub fn check(nights: &str) -> Result<u32, CheckError> {
    let nights = nights.parse::<u32>()?;
    Ok(nights * 650)
}

fn main() {
    let _ = check("2");
}
