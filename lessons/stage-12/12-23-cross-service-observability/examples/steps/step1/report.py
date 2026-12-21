"""从已归一的工作台样本生成一份验收报告。"""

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
    return []


# endregion audit


# region metrics
def availability(requests: list[RequestSample]) -> Availability:
    return {"correct": 0, "eligible": 0, "ratio": None}


def p95(requests: list[RequestSample]) -> int | None:
    return None


# endregion metrics


# region cost
def unit_cost(charges: list[Charge], completions: list[Completion]) -> Cost:
    return {"total_micros": 0, "completed": 0, "per_completion_micros": None}


# endregion cost


# region report
def build_report(sample: WorkbenchSample) -> Report:
    scope = sample["scope"]
    after = sample["after_sequence"]
    events = scoped_events(sample["events"], scope, sample["stream_id"])
    ordered = order_events(events, after)
    return {
        "source": "sample",
        "slo_30_day": "not_evaluated",
        "events": [row["event_id"] for row in ordered],
        "missing_ranges": missing_ranges(ordered, after),
        "audit": public_audit(sample["audit"], scope),
        "availability": availability(sample["requests"]),
        "p95_ms": p95(sample["requests"]),
        "cost": unit_cost(sample["charges"], sample["completions"]),
    }


# endregion report
