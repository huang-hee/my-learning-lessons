trait PolicyStore {
    fn get(&self, id: &str) -> Option<String>;
    fn copy(&self) -> Self;
    fn open(path: &str) -> Option<String>;
}

fn read(store: &dyn PolicyStore) -> Option<String> {
    store.get("travel@v2")
}

fn main() {}
