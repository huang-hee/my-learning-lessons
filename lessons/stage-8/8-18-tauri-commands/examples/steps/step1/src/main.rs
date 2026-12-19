use std::path::Path;

use travel_policy::read_policy;

fn main() {
    let Some(directory) = std::env::args_os().nth(1) else {
        println!("运行方式：cargo run --locked --quiet -- <样本目录>");
        return;
    };
    let root = Path::new(&directory);
    for (library, version) in [("travel", 1), ("travel", 2), ("finance", 2)] {
        match read_policy(root, library, "expense-policy", version) {
            Ok(document) => println!("{library} v{version}｜{}", document.text.trim_end()),
            Err(error) => println!("{library} v{version}｜{error:?}"),
        }
    }
}
