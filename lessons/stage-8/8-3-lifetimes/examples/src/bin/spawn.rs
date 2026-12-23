use std::thread;

const DEFAULT_LIBRARY: &str = "travel";

fn check(library: &str) {
    let owned = library.to_string();
    let worker = thread::spawn(move || println!("核对 {owned}"));
    worker.join().unwrap();
}

fn main() {
    check("finance");

    let worker = thread::spawn(|| println!("核对 {DEFAULT_LIBRARY}"));
    worker.join().unwrap();
}
