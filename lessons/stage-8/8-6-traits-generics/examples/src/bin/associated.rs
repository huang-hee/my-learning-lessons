trait Source {
    type Item;

    fn next_item(&mut self) -> Option<Self::Item>;
}

struct Versions {
    current: u32,
    last: u32,
}

impl Source for Versions {
    type Item = u32;

    fn next_item(&mut self) -> Option<u32> {
        if self.current == self.last {
            return None;
        }
        self.current += 1;
        Some(self.current)
    }
}

fn drain<S: Source>(mut source: S) -> Vec<S::Item> {
    let mut items = Vec::new();
    while let Some(item) = source.next_item() {
        items.push(item);
    }
    items
}

fn total<S: Source<Item = u32>>(source: S) -> u32 {
    let mut sum = 0;
    for item in drain(source) {
        sum += item;
    }
    sum
}

fn main() {
    println!(
        "{:?}",
        drain(Versions {
            current: 0,
            last: 3
        })
    );
    println!(
        "{}",
        total(Versions {
            current: 0,
            last: 3
        })
    );
}
