use std::{
    io::{self, BufRead, Write},
    path::PathBuf,
    process::ExitCode,
};

use stage12_desktop::{Action, Store};

fn run() -> Result<(), &'static str> {
    let mut args = std::env::args_os().skip(1);
    let path = args
        .next()
        .map(PathBuf::from)
        .filter(|_| args.next().is_none())
        .ok_or("用法：desktop-probe <SQLite 文件>")?;
    let mut store = Store::open(&path)?;
    let mut stdout = io::stdout().lock();
    for line in io::stdin().lock().lines() {
        let line = line.map_err(|_| "无法读取动作。")?;
        let action: Action = serde_json::from_str(&line).map_err(|_| "核对动作格式无效。")?;
        let state = store.apply(action)?;
        serde_json::to_writer(&mut stdout, &state).map_err(|_| "无法输出核对状态。")?;
        writeln!(&mut stdout).map_err(|_| "无法输出核对状态。")?;
        stdout.flush().map_err(|_| "无法输出核对状态。")?;
    }
    Ok(())
}

fn main() -> ExitCode {
    match run() {
        Ok(()) => ExitCode::SUCCESS,
        Err(error) => {
            eprintln!("{error}");
            ExitCode::FAILURE
        }
    }
}
