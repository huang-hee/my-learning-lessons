trait PolicyStore {
    fn get(&self, id: &str) -> Option<String>;
}

fn read<S: PolicyStore>(store: &S) -> Option<String> {
    store.get("travel@v2")
}

fn forward(store: &dyn PolicyStore) -> Option<String> {
    read(store)
}

fn main() {}
