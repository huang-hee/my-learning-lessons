fn record_if_library(record: &str, filter: &str) -> Option<&str> {
    let (library, _) = record.split_once('/')?;
    if library == filter {
        Some(record)
    } else {
        None
    }
}

fn main() {}
