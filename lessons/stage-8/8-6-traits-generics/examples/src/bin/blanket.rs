trait PolicyStore {
    fn get(&self, id: &str) -> Option<String>;
}

struct Memory;

impl PolicyStore for Memory {
    fn get(&self, id: &str) -> Option<String> {
        Some(format!("{id} 的正文"))
    }
}

impl<S: PolicyStore + ?Sized> PolicyStore for Box<S> {
    fn get(&self, id: &str) -> Option<String> {
        (**self).get(id)
    }
}

fn read<S: PolicyStore>(store: S) -> Option<String> {
    store.get("travel@v2")
}

fn main() {
    let chosen: Box<dyn PolicyStore> = Box::new(Memory);
    println!("{:?}", read(chosen));
    println!("{:?}", read(Memory));
}
