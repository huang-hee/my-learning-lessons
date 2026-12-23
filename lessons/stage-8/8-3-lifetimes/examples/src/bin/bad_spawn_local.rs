use std::thread;

fn main() {
    let library = String::from("travel");
    let worker = thread::spawn(|| println!("核对 {library}"));
    worker.join().unwrap();
}
