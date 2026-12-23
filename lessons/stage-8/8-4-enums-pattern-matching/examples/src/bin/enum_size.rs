#![allow(dead_code)] // 这里只量大小，不构造这些值

use std::mem::size_of;

enum Outcome {
    Applied,
    InvalidTransition,
}

enum Task {
    Running,
    Awaiting { version: u32, nightly_limit: u32 },
    Snapshot([u32; 256]),
}

enum BoxedTask {
    Running,
    Awaiting { version: u32, nightly_limit: u32 },
    Snapshot(Box<[u32; 256]>),
}

fn main() {
    println!("只有名字的枚举 {}", size_of::<Outcome>());
    println!("最大变体 1024 字节的枚举 {}", size_of::<Task>());
    println!("把大块数据放进 Box {}", size_of::<BoxedTask>());
    println!("--");
    println!(
        "u32 {}，Option<u32> {}",
        size_of::<u32>(),
        size_of::<Option<u32>>()
    );
    println!("Box<u32> {}", size_of::<Box<u32>>());
    println!("Option<Box<u32>> {}", size_of::<Option<Box<u32>>>());
    println!(
        "&str {}，Option<&str> {}",
        size_of::<&str>(),
        size_of::<Option<&str>>()
    );
    println!(
        "String {}，Option<String> {}",
        size_of::<String>(),
        size_of::<Option<String>>()
    );
}
