trait PolicyStore {
    fn get(&self) -> &str;
}

trait Cache {
    fn get(&self) -> &str;
}

struct Memory;

impl PolicyStore for Memory {
    fn get(&self) -> &str {
        "store"
    }
}

impl Cache for Memory {
    fn get(&self) -> &str {
        "cache"
    }
}

fn main() {
    println!("{}", PolicyStore::get(&Memory));
    println!("{}", Memory.get());
}
