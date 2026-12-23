use std::fmt::Display;

trait Audited: Display {
    fn log(&self) {
        println!("{self}");
    }
}

struct Memory;

impl Audited for Memory {}

fn main() {
    Memory.log();
}
