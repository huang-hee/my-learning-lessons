#[derive(Clone, Debug, PartialEq, Eq)]
pub struct DocumentRef {
    pub library: String,
    pub document: String,
    pub version: u32,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Draft {
    pub source: DocumentRef,
    pub nightly_limit: u32,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum TaskState {
    Queued,
    Running,
    AwaitingReview(Draft),
    Approved(Draft),
    Rejected { draft: Draft, reason: String },
}

#[derive(Debug)]
pub enum TaskEvent {
    Start,
    Submit(Draft),
    Approve,
    Reject(String),
}

#[derive(Debug, PartialEq, Eq)]
pub enum EventOutcome {
    Applied,
    InvalidTransition,
}

impl TaskState {
    pub fn label(&self) -> &'static str {
        "待实现"
    }
}

pub fn transition(state: TaskState, _event: TaskEvent) -> (TaskState, EventOutcome) {
    (state, EventOutcome::InvalidTransition)
}
