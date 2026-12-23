use std::sync::Mutex;

fn main() {
    let cached = Mutex::new(Some(500));
    let free = || cached.try_lock().is_ok();

    match *cached.lock().unwrap() {
        Some(rate) => println!("match 分支里 {rate}，锁空着吗：{}", free()),
        None => println!("没有缓存"),
    }
    if let Some(rate) = *cached.lock().unwrap() {
        println!("if let 里 {rate}，锁空着吗：{}", free());
    }
    if let Some(0) = *cached.lock().unwrap() {
        println!("额度是 0");
    } else {
        println!("else 里，锁空着吗：{}", free());
    }

    let hit = *cached.lock().unwrap();
    match hit {
        Some(rate) => println!("先取值再 match {rate}，锁空着吗：{}", free()),
        None => println!("没有缓存"),
    }

    let mut guard = cached.lock().unwrap();
    *guard = Some(650);
    println!("有名字的守卫还在，锁空着吗：{}", free());
    drop(guard);
    println!("drop 之后，锁空着吗：{}", free());
}
