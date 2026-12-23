use std::collections::{HashMap, HashSet};

#[derive(Debug, Clone, Default, PartialEq, Eq, Hash, PartialOrd, Ord)]
struct PolicyId {
    library: String,
    version: u32,
}

impl From<(&str, u32)> for PolicyId {
    fn from((library, version): (&str, u32)) -> Self {
        Self {
            library: library.to_owned(),
            version,
        }
    }
}

fn byte_count(text: impl AsRef<str>) -> usize {
    text.as_ref().len()
}

fn main() {
    let v2 = PolicyId::from(("travel", 2));
    let same: PolicyId = ("travel", 2).into();
    println!("Debug {v2:?}");
    println!("Default {:?}", PolicyId::default());
    println!("PartialEq {}", v2 == same);

    let mut ids = vec![v2.clone(), ("travel", 1).into(), ("finance", 9).into()];
    ids.sort();
    println!(
        "Ord {}",
        ids.iter()
            .map(|id| format!("{}{}", id.library, id.version))
            .collect::<Vec<_>>()
            .join(" < ")
    );

    let unique: HashSet<PolicyId> = [v2.clone(), same].into();
    let limits = HashMap::from([(v2.clone(), 650)]);
    println!(
        "Hash 去重后 {} 个，查到 {:?}",
        unique.len(),
        limits.get(&v2)
    );
    println!(
        "AsRef {} {}",
        byte_count("travel"),
        byte_count(String::from("v2"))
    );
}
