mod review {
    pub struct Draft {
        pub version: u32,
    }

    pub struct Approval {
        draft: Draft,
    }

    impl Approval {
        pub fn version(&self) -> u32 {
            self.draft.version
        }
    }

    pub enum Task {
        Running,
        Approved(Approval),
    }
}

use review::{Approval, Draft, Task};

fn main() {
    let mut task = Task::Running;
    if matches!(task, Task::Running) {
        let draft = Draft { version: 2 };
        task = Task::Approved(Approval { draft });
    }
    if let Task::Approved(approval) = task {
        println!("v{}", approval.version());
    }
}
