struct PolicyRef<'a> {
    library: &'a str,
    version: &'a str,
}

struct Policy {
    library: String,
    version: String,
}

impl PolicyRef<'_> {
    fn to_policy(&self) -> Policy {
        Policy {
            library: self.library.to_string(),
            version: self.version.to_string(),
        }
    }
}

fn main() {
    let saved = {
        let record = String::from("travel v2");
        let (library, version) = record.split_once(' ').unwrap();
        let policy = PolicyRef { library, version };
        println!("借用：{} {}", policy.library, policy.version);
        policy.to_policy()
    };
    println!("原文已释放：{} {}", saved.library, saved.version);
}
