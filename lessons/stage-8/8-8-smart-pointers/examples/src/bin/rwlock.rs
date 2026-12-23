use std::sync::RwLock;
use std::thread;

fn main() {
    let rates = RwLock::new(vec![500, 650]);

    let form = rates.read().unwrap();
    thread::scope(|scope| {
        scope.spawn(|| {
            println!("另一条线程能读吗：{}", rates.try_read().is_ok());
            println!("另一条线程能写吗：{}", rates.try_write().is_ok());
        });
    });
    println!("表单读到 {}", form[1]);
    drop(form);

    rates.write().unwrap().push(700);
    println!("没人读了再写：{:?}", rates.read().unwrap());
}
