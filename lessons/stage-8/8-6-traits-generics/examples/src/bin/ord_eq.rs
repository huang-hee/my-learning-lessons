use std::cmp::Ordering;
use std::collections::BTreeSet;

/// 只比版本：`==` 说不同，`cmp` 却说相同。
#[derive(PartialEq, Eq)]
struct ByVersion(&'static str, u32);

impl Ord for ByVersion {
    fn cmp(&self, other: &Self) -> Ordering {
        other.1.cmp(&self.1)
    }
}

impl PartialOrd for ByVersion {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}

/// 版本相同时再比库名，和 `==` 说法一致。
#[derive(PartialEq, Eq)]
struct NewestFirst(&'static str, u32);

impl Ord for NewestFirst {
    fn cmp(&self, other: &Self) -> Ordering {
        other.1.cmp(&self.1).then_with(|| self.0.cmp(other.0))
    }
}

impl PartialOrd for NewestFirst {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}

fn main() {
    let rows = [("travel", 1), ("travel", 2), ("finance", 2)];

    let mut set = BTreeSet::new();
    for (library, version) in rows {
        if !set.insert(ByVersion(library, version)) {
            println!("只比版本：丢了 {library} v{version}");
        }
    }
    println!("只比版本：剩 {} 份", set.len());

    let set: BTreeSet<_> = rows
        .map(|(library, version)| NewestFirst(library, version))
        .into();
    for NewestFirst(library, version) in &set {
        println!("版本加库名：{library} v{version}");
    }
}
