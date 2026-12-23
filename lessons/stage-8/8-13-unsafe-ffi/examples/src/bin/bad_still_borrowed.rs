fn main() {
    let mut limits = vec![500, 650];
    unsafe {
        let first = &limits[0];
        limits.push(900);
        println!("{first}");
    }
}
