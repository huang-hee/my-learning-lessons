trait PolicyStore {
    fn get(&self, id: &str) -> Option<String>;

    fn exists(&self, id: &str) -> bool {
        self.get(id).is_some()
    }
}

struct Memory {
    rows: Vec<(String, String)>,
}

impl PolicyStore for Memory {
    fn get(&self, id: &str) -> Option<String> {
        for (stored, text) in &self.rows {
            if stored == id {
                return Some(text.clone());
            }
        }
        None
    }
}

struct Folder {
    root: String,
}

impl PolicyStore for Folder {
    fn get(&self, id: &str) -> Option<String> {
        std::fs::read_to_string(format!("{}/{id}.txt", self.root)).ok()
    }

    fn exists(&self, id: &str) -> bool {
        std::path::Path::new(&format!("{}/{id}.txt", self.root)).exists()
    }
}

fn main() {
    let memory = Memory {
        rows: vec![("travel@v2".into(), "每晚 650 元".into())],
    };
    println!("{:?}", memory.get("travel@v2"));
    println!(
        "{} {}",
        memory.exists("travel@v2"),
        memory.exists("travel@v9")
    );

    let folder = Folder {
        root: "没有这个目录".into(),
    };
    println!("{}", folder.exists("travel@v2"));
}
