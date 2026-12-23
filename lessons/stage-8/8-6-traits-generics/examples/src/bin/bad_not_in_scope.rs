mod store {
    pub trait PolicyStore {
        fn get(&self, id: &str) -> Option<String>;
    }

    pub struct Memory;

    impl PolicyStore for Memory {
        fn get(&self, id: &str) -> Option<String> {
            Some(id.to_owned())
        }
    }
}

use store::Memory;

fn main() {
    println!("{:?}", Memory.get("travel@v2"));
}
