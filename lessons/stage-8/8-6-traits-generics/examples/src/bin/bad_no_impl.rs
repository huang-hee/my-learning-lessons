trait PolicyStore {
    fn get(&self, id: &str) -> Option<String>;
}

struct Remote;

impl Remote {
    fn get(&self, id: &str) -> Option<String> {
        Some(id.to_owned())
    }
}

fn read<S: PolicyStore>(store: &S, id: &str) -> Option<String> {
    store.get(id)
}

fn main() {
    let remote = Remote;
    println!("{:?}", remote.get("travel@v2"));
    println!("{:?}", read(&remote, "travel@v2"));
}
