use std::thread;

fn main() {
    let claims = vec![480, 540, 610];
    let worker = thread::spawn(|| claims.len());
    println!("{:?} {:?}", worker.join(), claims);
}
