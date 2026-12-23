trait PolicyStore {
    fn get(&self, id: &str) -> Option<String>;
    fn load<T: From<String>>(&self, id: &str) -> Option<T>;
}

fn read(store: &dyn PolicyStore) -> Option<String> {
    store.get("travel@v2")
}

fn main() {}
