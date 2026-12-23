use std::cell::Cell;

struct Source {
    rate: u32,
    reads: Cell<u32>,
}

impl Source {
    fn rate(&self) -> u32 {
        self.reads.set(self.reads.get() + 1);
        self.rate
    }
}

fn main() {
    let source = Source {
        rate: 650,
        reads: Cell::new(0),
    };
    let (form, sidebar) = (&source, &source);
    println!("{} {}", form.rate(), sidebar.rate());
    println!("读了 {} 次", source.reads.get());
}
