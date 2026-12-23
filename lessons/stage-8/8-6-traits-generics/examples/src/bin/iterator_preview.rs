struct Versions {
    current: u32,
    last: u32,
}

impl Iterator for Versions {
    type Item = u32;

    fn next(&mut self) -> Option<u32> {
        if self.current == self.last {
            return None;
        }
        self.current += 1;
        Some(self.current)
    }
}

fn main() {
    for version in (Versions {
        current: 0,
        last: 2,
    }) {
        println!("v{version}");
    }
    let versions = Versions {
        current: 0,
        last: 5,
    };
    println!("{}", versions.sum::<u32>());
}
