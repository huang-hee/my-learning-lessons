use std::thread;

fn check(library: &str) {
    let worker = thread::spawn(move || println!("核对 {library}"));
    worker.join().unwrap();
}

fn main() {
    check("travel");
}
