use std::cell::RefCell;
use std::rc::Rc;
use std::sync::{Arc, Mutex};

fn main() {
    let boxed = Box::new([500_u64; 100]);
    println!(
        "数组 {} 字节，Box {} 字节",
        size_of_val(&*boxed),
        size_of_val(&boxed)
    );

    let form = Rc::new(RefCell::new(500_u64));
    let sidebar = Rc::clone(&form);
    let watcher = Rc::downgrade(&form);
    println!(
        "句柄 {} 字节，同一个地址：{}",
        size_of_val(&form),
        Rc::ptr_eq(&form, &sidebar)
    );
    println!(
        "强计数 {}，弱计数 {}",
        Rc::strong_count(&form),
        Rc::weak_count(&form)
    );
    drop(sidebar);
    println!("侧栏离开后，强计数 {}", Rc::strong_count(&form));
    drop(form);
    println!("表单也离开后，还能取到吗：{:?}", watcher.upgrade());

    println!("u64 {} 字节", size_of::<u64>());
    println!("RefCell<u64> {} 字节", size_of::<RefCell<u64>>());
    println!("Mutex<u64> {} 字节", size_of::<Mutex<u64>>());
    println!("Arc<Mutex<u64>> {} 字节", size_of::<Arc<Mutex<u64>>>());
}
