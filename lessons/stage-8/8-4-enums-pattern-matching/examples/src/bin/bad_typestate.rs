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

impl Awaiting {
    fn approve(self) -> Approved {
        Approved { draft: self.draft }
    }
}

fn main() {
    let task = Running;
    let approved = task.approve();
    println!("已批准 v{}", approved.draft.version);
}
