struct Draft {
    version: u32,
}

struct Running;

struct Awaiting {
    draft: Draft,
}

struct Approved {
    draft: Draft,
}

impl Running {
    fn submit(self, draft: Draft) -> Awaiting {
        Awaiting { draft }
    }
}

impl Awaiting {
    fn approve(self) -> Approved {
        Approved { draft: self.draft }
    }
}

fn main() {
    let approved = Running.submit(Draft { version: 2 }).approve();
    println!("已批准 v{}", approved.draft.version);
}
