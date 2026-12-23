trait PolicyStore {
    fn get(&self, id: &str) -> Option<String>;

    fn load<T: From<String>>(&self, id: &str) -> Option<T>
    where
        Self: Sized,
    {
        self.get(id).map(T::from)
    }
}

struct Memory;

impl PolicyStore for Memory {
    fn get(&self, id: &str) -> Option<String> {
        Some(format!("{id} 的正文"))
    }
}

fn read(store: &dyn PolicyStore) -> Option<String> {
    store.get("travel@v2")
}

fn main() {
    println!("{:?}", read(&Memory));
    let text: Option<Box<str>> = Memory.load("travel@v1");
    println!("{text:?}");
}
