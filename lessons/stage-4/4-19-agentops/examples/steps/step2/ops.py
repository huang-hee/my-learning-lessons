from collections.abc import Sequence
from dataclasses import dataclass
from typing import Literal


# region trace-types
@dataclass(frozen=True)
class Span:
    span_id: str
    parent_id: str | None
    name: Literal["agent", "retrieval", "model"]
    elapsed_ms: int
    status: Literal["ok", "error", "skipped"]


@dataclass(frozen=True)
class Trace:
    trace_id: str
    prompt_version: str
    model: str
    corpus_version: str
    spans: tuple[Span, ...]


# endregion trace-types


@dataclass(frozen=True)
class Run:
    # 标识和状态由服务端产生。后三个字段是业务数据，不能交给追踪导出器。
    trace_id: str
    prompt_version: str
    model: str
    corpus_version: str
    total_ms: int
    retrieval_ms: int
    model_ms: int
    retrieval_ok: bool
    model_ok: bool | None
    question: str
    answer_text: str
    error_detail: str


# region build-trace
def build_trace(run: Run) -> Trace:
    model_status: Literal["ok", "error", "skipped"]
    if run.model_ok is None:
        model_status = "skipped"
    else:
        model_status = "ok" if run.model_ok else "error"
    completed = run.retrieval_ok and run.model_ok is True
    spans = (
        Span("agent", None, "agent", run.total_ms, "ok" if completed else "error"),
        Span(
            "retrieval",
            "agent",
            "retrieval",
            run.retrieval_ms,
            "ok" if run.retrieval_ok else "error",
        ),
        Span("model", "agent", "model", run.model_ms, model_status),
    )
    return Trace(run.trace_id, run.prompt_version, run.model, run.corpus_version, spans)


# endregion build-trace


# region feedback-types
@dataclass(frozen=True)
class Feedback:
    trace_id: str
    helpful: bool
    comment: str


@dataclass(frozen=True)
class Attribution:
    trace_id: str
    helpful: bool
    prompt_version: str | None
    reason: Literal["unmatched", "retrieval_error", "model_error", "unconfirmed"]


# endregion feedback-types


# region attribute-feedback
def attribute_feedback(traces: Sequence[Trace], feedback: Feedback) -> Attribution:
    matches = [trace for trace in traces if trace.trace_id == feedback.trace_id]
    if len(matches) != 1:
        return Attribution(feedback.trace_id, feedback.helpful, None, "unmatched")
    trace = matches[0]
    statuses = {span.name: span.status for span in trace.spans}
    reason: Literal["retrieval_error", "model_error", "unconfirmed"]
    if statuses.get("retrieval") == "error":
        reason = "retrieval_error"
    elif statuses.get("model") == "error":
        reason = "model_error"
    else:
        reason = "unconfirmed"
    return Attribution(feedback.trace_id, feedback.helpful, trace.prompt_version, reason)


# endregion attribute-feedback


# region replay-types
@dataclass(frozen=True)
class Answer:
    text: str | None  # None 表示拒答
    source: str | None


@dataclass(frozen=True)
class Case:
    case_id: str
    question: str
    expected: Answer


@dataclass(frozen=True)
class Result:
    case_id: str
    answer: Answer
    input_tokens: int | None
    output_tokens: int | None


@dataclass(frozen=True)
class Replay:
    prompt_version: str
    model: str
    corpus_version: str
    dataset_version: str
    settings_version: str
    results: tuple[Result, ...]


# endregion replay-types


# region report-types
@dataclass(frozen=True)
class Measurement:
    passed: bool
    tokens: int | None
    budget: Literal["within", "exceeded", "unknown"]


@dataclass(frozen=True)
class Change:
    case_id: str
    before: Measurement
    after: Measurement
    outcome: Literal["improved", "regressed", "stable_pass", "stable_fail"]


@dataclass(frozen=True)
class Totals:
    passed: int
    tokens: int | None
    exceeded: int
    unknown: int


@dataclass(frozen=True)
class Report:
    before_version: str
    after_version: str
    corpus_version: str
    dataset_version: str
    model: str
    settings_version: str
    token_limit: int
    rows: tuple[Change, ...]
    before: Totals
    after: Totals


# endregion report-types


# region compare
def compare_versions(
    cases: Sequence[Case], baseline: Replay, candidate: Replay, *, token_limit: int
) -> Report:
    empty = Totals(0, None, 0, 0)
    return Report(
        baseline.prompt_version,
        candidate.prompt_version,
        baseline.corpus_version,
        baseline.dataset_version,
        baseline.model,
        baseline.settings_version,
        token_limit,
        (),
        empty,
        empty,
    )


# endregion compare
