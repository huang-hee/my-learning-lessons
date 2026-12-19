use std::thread;

use policy_cache::{LocalCache, PolicyId, PolicySource, ThreadCache};

fn travel(version: &str) -> PolicyId {
    PolicyId::new("travel", "expense-policy", version)
}

fn demo_source() {
    let source = PolicySource::End
        .prepend(travel("v1"), 500)
        .prepend(travel("v2"), 650);
    println!("第一幕：查找规则源");
    println!("travel v1：{:?}", source.find(&travel("v1")));
    println!("travel v2：{:?}", source.find(&travel("v2")));
}

fn demo_local() {
    println!("第二幕：在同一线程核对两次");
    let form = LocalCache::default();
    let sidebar = form.clone();
    for view in [form, sidebar] {
        let rate = view.get_or_load(travel("v2"), || {
            println!("读取 travel v2");
            650
        });
        println!("每晚 {rate} 元");
    }
}

fn demo_threads() {
    println!("第三幕：在两个线程核对");
    let cache = ThreadCache::default();
    let workers = [cache.clone(), cache].map(|view| {
        thread::spawn(move || {
            view.get_or_load(travel("v1"), || {
                println!("读取 travel v1");
                500
            })
        })
    });
    for worker in workers {
        let rate = worker.join().expect("核对线程未能完成");
        println!("每晚 {rate} 元");
    }
}

fn main() {
    demo_source();
    demo_local();
    demo_threads();
}
