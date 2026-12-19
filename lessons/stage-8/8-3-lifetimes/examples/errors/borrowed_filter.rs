fn library_if_matches<'a>(record: &'a str, filter: &str) -> Option<&'a str> {
    let (library, _) = record.split_once('/')?;
    if library == filter {
        Some(filter)
    } else {
        None
    }
}

fn main() {}
