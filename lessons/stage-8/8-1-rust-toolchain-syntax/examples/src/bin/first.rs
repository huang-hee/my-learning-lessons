fn total_limit(per_night: u32, nights: u32) -> u32 {
    return per_night * nights;
}

fn main() {
    println!("两晚上限 {} 元", total_limit(650, 2));
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn multiplies_by_nights() {
        assert_eq!(total_limit(650, 2), 1_300);
    }
}
