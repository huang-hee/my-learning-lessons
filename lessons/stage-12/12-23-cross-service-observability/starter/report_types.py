"""验收工作表的数据结构。名称按 Python 习惯书写。"""

from typing import Literal, TypedDict


class Scope(TypedDict):
    tenant_id: str
    workspace_id: str


class Event(Scope):
    stream_id: str
    sequence: int
    event_id: str


class RequestSample(Scope):
    eligible: bool
    correct: bool
    elapsed_ms: int


class Charge(Scope):
    run_id: str
    micros: int


class Completion(Scope):
    run_id: str


class AuditEntry(TypedDict):
    event_id: str
    request_id: str
    trace_id: str
    action: str


class AuditRecord(Scope, AuditEntry):
    internal_detail: str


class WorkbenchSample(TypedDict):
    scope: Scope
    stream_id: str
    after_sequence: int
    events: list[Event]
    audit: list[AuditRecord]
    requests: list[RequestSample]
    charges: list[Charge]
    completions: list[Completion]


class Availability(TypedDict):
    correct: int
    eligible: int
    ratio: float | None


class Cost(TypedDict):
    total_micros: int
    completed: int
    per_completion_micros: float | None


class Report(TypedDict):
    source: Literal["sample"]
    slo_30_day: Literal["not_evaluated"]
    events: list[str]
    missing_ranges: list[tuple[int, int]]
    audit: list[AuditEntry]
    availability: Availability
    p95_ms: int | None
    cost: Cost
