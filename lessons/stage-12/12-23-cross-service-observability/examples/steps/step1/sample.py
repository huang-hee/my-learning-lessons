"""固定教学样本，不采集真实工作台请求。"""

from report_types import Event, Scope, WorkbenchSample

SCOPE: Scope = {"tenant_id": "t-A", "workspace_id": "w-1"}
OTHER_SCOPE: Scope = {"tenant_id": "t-B", "workspace_id": "w-1"}


def event(scope: Scope, sequence: int, event_id: str) -> Event:
    return {**scope, "stream_id": "run-42", "sequence": sequence, "event_id": event_id}


def workbench_sample() -> WorkbenchSample:
    return {
        "scope": SCOPE,
        "stream_id": "run-42",
        "after_sequence": 5,
        "events": [
            event(SCOPE, 8, "evt-8"),
            event(SCOPE, 6, "evt-6"),
            event(SCOPE, 8, "evt-8"),
            event(OTHER_SCOPE, 7, "evt-other"),
        ],
        "audit": [
            {
                **SCOPE,
                "event_id": "approval-1",
                "request_id": "req-01",
                "trace_id": "trace-A",
                "action": "delivery_dead_letter",
                "internal_detail": "样本内部详情",
            },
            {
                **SCOPE,
                "event_id": "approval-1",
                "request_id": "req-02",
                "trace_id": "trace-A",
                "action": "delivery_replay",
                "internal_detail": "样本内部详情",
            },
        ],
        "requests": [
            {**SCOPE, "eligible": True, "correct": True, "elapsed_ms": 370},
            {**SCOPE, "eligible": True, "correct": True, "elapsed_ms": 530},
            {**SCOPE, "eligible": True, "correct": False, "elapsed_ms": 3000},
            {**SCOPE, "eligible": False, "correct": True, "elapsed_ms": 80},
        ],
        "charges": [
            {**SCOPE, "run_id": "run-ok", "micros": 8},
            {**SCOPE, "run_id": "run-ok", "micros": 12},
            {**SCOPE, "run_id": "run-failed", "micros": 6},
        ],
        "completions": [{**SCOPE, "run_id": "run-ok"}],
    }
