pub fn nightly_limit(version: &str) -> u32 {
    if version == "v1" { 500 } else { 650 }
}

pub fn total_limit(per_night: u32, nights: u32) -> u32 {
    per_night * nights
}
