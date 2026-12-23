mod homemade {
    // 标准库里就是这样写的，这里去掉了文档注释和编译器用的属性。
    pub enum Option<T> {
        None,
        Some(T),
    }

    pub enum Result<T, E> {
        Ok(T),
        Err(E),
    }
}

use homemade::{Option, Result};

fn limit_of(version: u32) -> Option<u32> {
    match version {
        1 => Option::Some(500),
        2 => Option::Some(650),
        _ => Option::None,
    }
}

fn nightly_limit(version: u32) -> Result<u32, String> {
    match limit_of(version) {
        Option::Some(limit) => Result::Ok(limit),
        Option::None => Result::Err(format!("没有 v{version} 这一版制度")),
    }
}

fn main() {
    for version in [2, 9] {
        match nightly_limit(version) {
            Result::Ok(limit) => println!("v{version}：每晚 {limit}"),
            Result::Err(reason) => println!("v{version}：{reason}"),
        }
    }
}
