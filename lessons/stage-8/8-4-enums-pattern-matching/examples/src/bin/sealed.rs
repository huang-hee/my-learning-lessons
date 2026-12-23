mod review {
    #[derive(Debug)]
    pub struct Draft {
        pub version: u32,
        pub nightly_limit: u32,
    }

    /// 批准过的草稿。字段没有 pub，模块外面写不出这个值。
    #[derive(Debug)]
    pub struct Approval {
        draft: Draft,
    }

    impl Approval {
        pub fn draft(&self) -> &Draft {
            &self.draft
        }
    }

    #[derive(Debug)]
    pub enum Task {
        Running,
        Awaiting(Draft),
        Approved(Approval),
    }

    impl Task {
        pub fn approve(self) -> Task {
            match self {
                Task::Awaiting(draft) => Task::Approved(Approval { draft }),
                other => other,
            }
        }
    }
}

use review::{Draft, Task};

fn main() {
    let draft = Draft {
        version: 2,
        nightly_limit: 650,
    };
    for task in [Task::Running, Task::Awaiting(draft)] {
        match task.approve() {
            Task::Approved(approval) => {
                let draft = approval.draft();
                println!("已批准 v{}，每晚 {}", draft.version, draft.nightly_limit);
            }
            other => println!("没有批准：{other:?}"),
        }
    }
}
