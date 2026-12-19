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
        match self {
            Self::Queued => "待开始",
            Self::Running => "核对中",
            Self::AwaitingReview(_) => "待审核",
            Self::Approved(_) => "已批准",
            Self::Rejected { .. } => "已驳回",
        }
    }
}

pub fn transition(state: TaskState, event: TaskEvent) -> (TaskState, EventOutcome) {
    use EventOutcome::{Applied, InvalidTransition};
    use TaskEvent::{Approve, Reject, Start, Submit};
    use TaskState::{Approved, AwaitingReview, Queued, Rejected, Running};

    match (state, event) {
        (Queued, Start) => (Running, Applied),
        (Running, Submit(draft)) => (AwaitingReview(draft), Applied),
        (AwaitingReview(draft), Approve) => (Approved(draft), Applied),
        (AwaitingReview(draft), Reject(reason)) => (Rejected { draft, reason }, Applied),
        (state, Start | Submit(_) | Approve | Reject(_)) => (state, InvalidTransition),
    }
}
