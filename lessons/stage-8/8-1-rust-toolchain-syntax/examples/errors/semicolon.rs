fn total_limit(per_night: u32, nights: u32) -> u32 {
    per_night * nights;
}

fn main() {
    println!("{}", total_limit(650, 2));
}
