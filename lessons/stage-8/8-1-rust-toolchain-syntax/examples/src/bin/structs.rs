#[derive(Debug, Clone)]
struct Policy {
    library: String,
    version: u32,
    nightly_limit: u32,
}

impl Policy {
    fn new(library: &str, version: u32) -> Policy {
        let nightly_limit = if version == 1 { 500 } else { 650 };
        Policy {
            library: library.to_string(),
            version,
            nightly_limit,
        }
    }

    fn limit_for(&self, nights: u32) -> u32 {
        self.nightly_limit * nights
    }

    fn raise(&mut self, amount: u32) {
        self.nightly_limit += amount;
    }

    fn into_library(self) -> String {
        self.library
    }
}

fn main() {
    let policy = Policy::new("travel", 2);
    println!("两晚上限 {}", policy.limit_for(2));

    let mut draft = Policy {
        version: 3,
        ..policy.clone()
    };
    draft.raise(50);
    println!(
        "{} 库 v{} 每晚 {}",
        draft.library, draft.version, draft.nightly_limit
    );

    println!("{policy:?}");
    println!("{draft:#?}");

    let library = draft.into_library();
    println!("取出库名：{library}");
}
