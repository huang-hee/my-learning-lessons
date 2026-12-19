use std::panic::catch_unwind;

use lesson_8_4_enums_pattern_matching::{
    DocumentRef, Draft, EventOutcome, TaskEvent, TaskState, transition,
};

use EventOutcome::{Applied, InvalidTransition};
use TaskEvent::{Approve, Reject, Start, Submit};
use TaskState::{Approved, AwaitingReview, Queued, Rejected, Running};

fn draft(library: &str, document: &str, version: u32, nightly_limit: u32) -> Draft {
    Draft {
        source: DocumentRef {
            library: library.to_owned(),
            document: document.to_owned(),
            version,
        },
        nightly_limit,
    }
}

fn sample() -> Draft {
    draft("travel", "expense-policy", 2, 650)
}

fn reason() -> String {
    String::from("需要补充原文依据")
}

fn check(
    previous: TaskState,
    event: TaskEvent,
    expected_state: TaskState,
    expected_outcome: EventOutcome,
) -> TaskState {
    let input = format!("{previous:?} + {event:?}");
    let expected = (expected_state, expected_outcome);
    let actual = catch_unwind(|| transition(previous, event)).unwrap_or_else(|_| {
        panic!("处理 {input} 时程序中断\n期望：返回 {expected:?}\n实际：触发 panic");
    });
    if actual != expected {
        panic!("处理 {input} 得到了错误结果\n期望：{expected:?}\n实际：{actual:?}");
    }
    actual.0
}

fn refuse(state: TaskState, event: TaskEvent) -> TaskState {
    check(state.clone(), event, state, InvalidTransition)
}

fn submit(state: TaskState, draft: Draft) -> TaskState {
    check(state, Submit(draft.clone()), AwaitingReview(draft), Applied)
}

#[test]
fn labels_all_states() {
    let states = [
        (Queued, "待开始"),
        (Running, "核对中"),
        (AwaitingReview(sample()), "待审核"),
        (Approved(sample()), "已批准"),
        (
            Rejected {
                draft: sample(),
                reason: reason(),
            },
            "已驳回",
        ),
    ];
    for (state, expected) in states {
        let actual = catch_unwind(|| state.label()).unwrap_or_else(|_| {
            panic!("读取 {state:?} 的名称时程序中断\n期望：{expected}\n实际：触发 panic");
        });
        if actual != expected {
            panic!("{state:?} 的名称有误\n期望：{expected}\n实际：{actual}");
        }
    }
}

#[test]
fn starts_only_from_queue() {
    check(Queued, Start, Running, Applied);
    refuse(Running, Start);
    refuse(AwaitingReview(sample()), Start);
}

#[test]
fn submits_only_while_running() {
    submit(Running, draft("travel", "expense-policy", 1, 500));
    submit(Running, draft("travel", "expense-policy", 2, 650));
    submit(Running, draft("office", "lodging", 7, 812));
    refuse(Queued, Submit(sample()));
    refuse(
        AwaitingReview(sample()),
        Submit(draft("travel", "expense-policy", 1, 500)),
    );
}

#[test]
fn approves_only_awaiting_review() {
    for draft in [
        sample(),
        draft("travel", "expense-policy", 1, 500),
        draft("finance", "lodging", 7, 812),
    ] {
        check(
            AwaitingReview(draft.clone()),
            Approve,
            Approved(draft),
            Applied,
        );
    }
    refuse(Queued, Approve);
    refuse(Running, Approve);
}

#[test]
fn rejects_only_awaiting_review() {
    for (draft, text) in [
        (sample(), reason()),
        (
            draft("finance", "lodging", 7, 812),
            String::from("  核对段落 2 🧳\n"),
        ),
    ] {
        check(
            AwaitingReview(draft.clone()),
            Reject(text.clone()),
            Rejected {
                draft,
                reason: text,
            },
            Applied,
        );
    }
    refuse(Queued, Reject(reason()));
    refuse(Running, Reject(reason()));
}

#[test]
fn keeps_terminal_states() {
    let approved = Approved(draft("finance", "expense-policy", 1, 913));
    let rejected = Rejected {
        draft: sample(),
        reason: reason(),
    };
    for state in [approved, rejected] {
        for event in [
            Start,
            Submit(draft("travel", "expense-policy", 1, 500)),
            Approve,
            Reject(String::from("第二次审核")),
        ] {
            refuse(state.clone(), event);
        }
    }
}

#[test]
fn keeps_documents_distinct() {
    // finance 的金额在这里是判题输入，用来检测丢字段和写死输出。
    let finance = draft("finance", "expense-policy", 1, 913);
    let travel_old = draft("travel", "expense-policy", 1, 500);
    let travel_new = draft("travel", "expense-policy", 2, 650);
    let first = submit(check(Queued, Start, Running, Applied), travel_old.clone());
    let second = submit(check(Queued, Start, Running, Applied), finance.clone());
    let third = submit(check(Queued, Start, Running, Applied), travel_new.clone());

    check(second, Approve, Approved(finance), Applied);
    let first = refuse(first, Submit(travel_new.clone()));
    check(third, Approve, Approved(travel_new), Applied);
    check(
        first,
        Reject(reason()),
        Rejected {
            draft: travel_old,
            reason: reason(),
        },
        Applied,
    );
}
