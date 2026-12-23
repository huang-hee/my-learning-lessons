trait PolicyStore {
    fn get(&self, id: &str) -> Option<String>;
    fn exists(&self, id: &str) -> bool {
        self.get(id).is_some()
    }
}

struct Remote;

impl PolicyStore for Remote {
    fn exists(&self, _id: &str) -> bool {
        true
    }
}

fn main() {
    println!("{:?}", Remote.get("travel@v2"));
}
