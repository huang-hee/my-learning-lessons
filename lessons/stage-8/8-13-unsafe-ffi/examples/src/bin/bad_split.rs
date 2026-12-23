fn halves(limits: &mut [u32], middle: usize) -> (&mut [u32], &mut [u32]) {
    (&mut limits[..middle], &mut limits[middle..])
}

fn main() {
    let mut limits = [500, 650, 900];
    let (left, right) = halves(&mut limits, 1);
    left[0] += right[0];
}
