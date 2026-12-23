#[derive(Debug)]
pub enum InputError {
    MissingVersion,
}

pub fn version(policy: &str) -> Result<&str, InputError> {
    let (_, version) = policy.split_once("@v")?;
    Ok(version)
}

fn main() {
    println!("{:?}", version("travel/expense-policy"));
    println!("{:?}", InputError::MissingVersion);
}
