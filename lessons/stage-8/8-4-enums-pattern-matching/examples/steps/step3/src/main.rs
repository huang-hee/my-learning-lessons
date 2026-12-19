use lesson_8_4_enums_pattern_matching::{
    DocumentRef, Draft, EventOutcome, TaskEvent, TaskState, transition,
};

fn draft(version: u32, nightly_limit: u32) -> Draft {
    Draft {
        source: DocumentRef {
            library: String::from("travel"),
            document: String::from("expense-policy"),
            version,
        },
        nightly_limit,
    }
}

fn show_draft(draft: &Draft) {
    println!(
        "  {}/{} v{}：{} 元/晚",
        draft.source.library, draft.source.document, draft.source.version, draft.nightly_limit
    );
}

fn apply(state: TaskState, event: TaskEvent) -> TaskState {
    let before = state.label();
    let action = match &event {
        TaskEvent::Start => "开始",
        TaskEvent::Submit(_) => "提交草稿",
        TaskEvent::Approve => "批准",
        TaskEvent::Reject(_) => "驳回",
    };
    let (next, outcome) = transition(state, event);
    let outcome_label = match outcome {
        EventOutcome::Applied => "已处理",
        EventOutcome::InvalidTransition => "时机不合法",
    };
    println!("{before} + {action} → {}（{outcome_label}）", next.label());
    next
}

fn main() {
    println!("第 1 幕 · 过早批准，正确时机再批准");
    let state = apply(TaskState::Queued, TaskEvent::Start);
    let state = apply(state, TaskEvent::Approve);
    let state = apply(state, TaskEvent::Submit(draft(2, 650)));
    let state = apply(state, TaskEvent::Approve);
    if let TaskState::Approved(draft) = &state {
        show_draft(draft);
    }

    println!("第 2 幕 · 驳回旧版草稿，迟到批准不能覆盖结果");
    let state = apply(TaskState::Queued, TaskEvent::Start);
    let state = apply(state, TaskEvent::Submit(draft(1, 500)));
    let state = apply(state, TaskEvent::Reject(String::from("请复核最新版本")));
    let state = apply(state, TaskEvent::Approve);
    if let TaskState::Rejected { draft, reason } = &state {
        show_draft(draft);
        println!("  驳回原因：{reason}");
    }
}
