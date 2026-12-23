trait PolicyStore {
    fn get(&self, id: &str) -> Option<String>;
}

struct Memory;

impl PolicyStore for Memory {
    fn get(&self, id: &str) -> Option<String> {
        Some(id.to_owned())
    }
}

fn read<S: PolicyStore>(store: S) -> Option<String> {
    store.get("travel@v2")
}

fn main() {
    let chosen: Box<dyn PolicyStore> = Box::new(Memory);
    println!("{:?}", read(chosen));
}
