use std::{rc::Rc, thread};

fn main() {
    let policy = Rc::new(String::from("差旅制度"));
    let worker = thread::spawn(move || println!("{}", policy.as_str()));
    worker.join().expect("工作线程应正常退出");
}
