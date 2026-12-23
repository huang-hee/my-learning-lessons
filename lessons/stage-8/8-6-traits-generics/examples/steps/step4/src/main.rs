use std::env;
use std::path::PathBuf;
use std::process::ExitCode;

use policy_store::{
    FileStore, Layered, Lookup, MemoryStore, PolicyId, StoreError, read_dynamic, read_static,
    select_store,
};

fn policy(library: &str, version: u32) -> PolicyId {
    PolicyId::new(library, "expense-policy", version).expect("示例中的制度身份固定合法")
}

fn memory() -> MemoryStore {
    MemoryStore::new(vec![
        (policy("travel", 1), "每晚 500 元".to_owned()),
        (policy("travel", 2), "每晚 650 元".to_owned()),
        (policy("finance", 2), "财务库：由财务复核".to_owned()),
    ])
}

fn files() -> FileStore {
    FileStore::new(PathBuf::from("fixtures"))
}

fn show(label: &str, result: Lookup) {
    match result {
        Ok(Some(text)) => println!("{label}：{text}"),
        Ok(None) => println!("{label}：制度不存在"),
        Err(StoreError::Read { path, source }) => {
            println!(
                "{label}：读取 {} 失败（{:?}）",
                path.display(),
                source.kind()
            );
        }
    }
}

// #region dynamic_demo
fn show_selected(mode: &str) -> bool {
    let Some(store) = select_store(mode, memory(), files()) else {
        return false;
    };

    for (library, version) in [("travel", 2), ("finance", 2), ("travel", 9)] {
        let label = format!("{mode} 读取 {library}/expense-policy@v{version}");
        show(
            &label,
            read_dynamic(store.as_ref(), &policy(library, version)),
        );
    }
    true
}
// #endregion dynamic_demo

fn main() -> ExitCode {
    if let Some(mode) = env::args().nth(1) {
        return if show_selected(&mode) {
            ExitCode::SUCCESS
        } else {
            eprintln!("无法选择后端：{mode}。用法：cargo run -- memory 或 cargo run -- file");
            ExitCode::from(2)
        };
    }

    // #region static_demo
    println!("第 1 幕：静态分发，调用时已知两种后端的类型");
    let id = policy("travel", 1);
    show("内存", read_static(&memory(), &id));
    show("文件", read_static(&files(), &id));
    // #endregion static_demo

    println!("第 2 幕：动态分发，按运行时选项读取");
    for mode in ["memory", "file"] {
        if !show_selected(mode) {
            println!("{mode}：后端尚不可用");
        }
    }

    // #region layered_demo
    println!("第 3 幕：组合后端，内存里只有修订过的 v2");
    let draft = MemoryStore::new(vec![(
        policy("travel", 2),
        "每晚 700 元（修订稿）".to_owned(),
    )]);
    if let Some(chosen) = select_store("memory", draft, files()) {
        let store = Layered::new(chosen, files());
        show("v2", read_static(&store, &policy("travel", 2)));
        show("v1", read_static(&store, &policy("travel", 1)));
        show("v9", read_static(&store, &policy("travel", 9)));
    }
    // #endregion layered_demo
    ExitCode::SUCCESS
}
