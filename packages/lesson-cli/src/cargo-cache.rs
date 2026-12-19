use std::env;
use std::fs::{self, File};
use std::io;
use std::path::PathBuf;
use std::process::{self, Command};

fn run() -> io::Result<i32> {
    let mut args = env::args_os().skip(1);
    let shared = PathBuf::from(args.next().expect("missing shared cache directory"));
    let isolated = PathBuf::from(args.next().expect("missing isolated cache directory"));
    fs::create_dir_all(&shared)?;
    let lock = File::options()
        .write(true)
        .create(true)
        .truncate(false)
        .open(shared.join(".lesson-cache-lock"))?;

    // Cargo 的构建锁在测试开始前释放。这个句柄持有到 cargo test 退出，
    // 让测试仍能读取自己构建的二进制和资源。并发调用直接走临时目录。
    let cache = if lock.try_lock().is_ok() {
        shared
    } else {
        isolated
    };
    let status = Command::new("cargo")
        .env("CARGO_TARGET_DIR", &cache)
        .env("CARGO_BUILD_BUILD_DIR", cache)
        .args(args)
        .status()?;
    Ok(status.code().unwrap_or(1))
}

fn main() {
    let code = run().unwrap_or_else(|error| {
        eprintln!("无法运行 Cargo 判题：{error}");
        1
    });
    process::exit(code);
}
