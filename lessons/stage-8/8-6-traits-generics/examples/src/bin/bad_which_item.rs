trait Read<T> {
    fn read(&self) -> T;
}

struct Version(u32);

impl Read<u32> for Version {
    fn read(&self) -> u32 {
        self.0
    }
}

impl Read<String> for Version {
    fn read(&self) -> String {
        format!("v{}", self.0)
    }
}

fn main() {
    let number: u32 = Version(2).read();
    println!("{number}");
    let value = Version(2).read();
}
