trait PolicyStore {
    fn get(&self, id: &str) -> Option<String>;
}

fn keep<S: PolicyStore>(store: S) -> Box<dyn PolicyStore> {
    Box::new(store)
}

fn main() {}
