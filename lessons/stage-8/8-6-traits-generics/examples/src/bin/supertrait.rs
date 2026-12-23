use std::fmt::{self, Display};

trait PolicyStore {
    fn get(&self, id: &str) -> Option<String>;
}

trait Audited: PolicyStore + Display {
    fn get_logged(&self, id: &str) -> Option<String> {
        println!("[{self}] 读取 {id}");
        self.get(id)
    }
}

struct Memory;

impl PolicyStore for Memory {
    fn get(&self, _id: &str) -> Option<String> {
        Some("每晚 650 元".into())
    }
}

impl Display for Memory {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("内存")
    }
}

impl Audited for Memory {}

fn plain(store: &dyn PolicyStore) -> bool {
    store.get("travel@v2").is_some()
}

fn main() {
    let store: Box<dyn Audited> = Box::new(Memory);
    println!("{:?}", store.get_logged("travel@v2"));
    println!("{}", plain(store.as_ref()));
}
