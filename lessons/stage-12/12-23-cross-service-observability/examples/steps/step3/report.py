"""从已归一的工作台样本生成一份验收报告。"""

from math import ceil

from report_types import (
    AuditEntry,
    AuditRecord,
    Availability,
    Charge,
    Completion,
    Cost,
    Event,
    Report,
    RequestSample,
    Scope,
    WorkbenchSample,
)


def in_scope(row: Scope, scope: Scope) -> bool:
    return (row["tenant_id"], row["workspace_id"]) == (scope["tenant_id"], scope["workspace_id"])


# region scope_events
def scoped_events(events: list[Event], scope: Scope, stream_id: str) -> list[Event]:
    return [row for row in events if in_scope(row, scope) and row["stream_id"] == stream_id]


# endregion scope_events


# region order_events
def order_events(events: list[Event], after: int) -> list[Event]:
    by_sequence: dict[int, Event] = {}
    by_event: dict[str, int] = {}
    for event in events:
        sequence = event["sequence"]
        event_id = event["event_id"]
        if sequence <= after:
            continue
        if by_event.get(event_id, sequence) != sequence or (
            sequence in by_sequence and by_sequence[sequence]["event_id"] != event_id
        ):
            raise ValueError("事件编号与序号不再一一对应")
        by_sequence[sequence] = event
        by_event[event_id] = sequence
    return [by_sequence[sequence] for sequence in sorted(by_sequence)]


# endregion order_events


# region missing
def missing_ranges(ordered: list[Event], after: int) -> list[tuple[int, int]]:
    gaps = []
    expected = after + 1
    for row in ordered:
        sequence = row["sequence"]
        if sequence > expected:
            gaps.append((expected, sequence - 1))
        expected = sequence + 1
    return gaps


# endregion missing


# region audit
def public_audit(records: list[AuditRecord], scope: Scope) -> list[AuditEntry]:
    return [
        {
            "event_id": row["event_id"],
            "request_id": row["request_id"],
            "trace_id": row["trace_id"],
            "action": row["action"],
        }
        for row in records
        if in_scope(row, scope)
    ]


# endregion audit


# region metrics
def availability(requests: list[RequestSample]) -> Availability:
    eligible = [row for row in requests if row["eligible"]]
    correct = sum(row["correct"] for row in eligible)
    return {
        "correct": correct,
        "eligible": len(eligible),
        "ratio": correct / len(eligible) if eligible else None,
    }


def p95(requests: list[RequestSample]) -> int | None:
    times = sorted(row["elapsed_ms"] for row in requests if row["eligible"] and row["correct"])
    return times[ceil(len(times) * 0.95) - 1] if times else None


# endregion metrics


# region cost
def unit_cost(charges: list[Charge], completions: list[Completion]) -> Cost:
    total = sum(row["micros"] for row in charges)
    completed = len({row["run_id"] for row in completions})
    return {
        "total_micros": total,
        "completed": completed,
        "per_completion_micros": total / completed if completed else None,
    }


# endregion cost


# region report
def build_report(sample: WorkbenchSample) -> Report:
    scope = sample["scope"]
    after = sample["after_sequence"]
    events = scoped_events(sample["events"], scope, sample["stream_id"])
    ordered = order_events(events, after)
    requests = [row for row in sample["requests"] if in_scope(row, scope)]
    charges = [row for row in sample["charges"] if in_scope(row, scope)]
    completions = [row for row in sample["completions"] if in_scope(row, scope)]
    return {
        "source": "sample",
        "slo_30_day": "not_evaluated",
        "events": [row["event_id"] for row in ordered],
        "missing_ranges": missing_ranges(ordered, after),
        "audit": public_audit(sample["audit"], scope),
        "availability": availability(requests),
        "p95_ms": p95(requests),
        "cost": unit_cost(charges, completions),
    }


# endregion report
