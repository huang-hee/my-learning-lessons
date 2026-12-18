from collections import Counter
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


# region compare-inputs
def comparable_results(
    cases: Sequence[Case], baseline: Replay, candidate: Replay
) -> tuple[dict[str, Result], dict[str, Result]]:
    if baseline.prompt_version == candidate.prompt_version:
        raise ValueError("请选择不同的提示词版本")
    for field in ("model", "corpus_version", "dataset_version", "settings_version"):
        if getattr(baseline, field) != getattr(candidate, field):
            raise ValueError(f"回放条件不同：{field}")
    ids = {case.case_id for case in cases}
    if not ids or len(ids) != len(cases):
        raise ValueError("评测集必须非空且用例 ID 唯一")
    before = {result.case_id: result for result in baseline.results}
    after = {result.case_id: result for result in candidate.results}
    for index, replay in ((before, baseline), (after, candidate)):
        if index.keys() != ids or len(index) != len(replay.results):
            raise ValueError(f"{replay.prompt_version} 的回放须与评测集逐题对应")
    return before, after


# endregion compare-inputs


# region measure
def measure(case: Case, result: Result, limit: int) -> Measurement:
    passed = result.answer == case.expected
    if result.input_tokens is None or result.output_tokens is None:
        return Measurement(passed, None, "unknown")
    tokens = result.input_tokens + result.output_tokens
    return Measurement(passed, tokens, "exceeded" if tokens > limit else "within")


def compare_case(case: Case, before: Result, after: Result, limit: int) -> Change:
    old = measure(case, before, limit)
    new = measure(case, after, limit)
    outcomes: dict[
        tuple[bool, bool], Literal["improved", "regressed", "stable_pass", "stable_fail"]
    ] = {
        (False, True): "improved",
        (True, False): "regressed",
        (True, True): "stable_pass",
        (False, False): "stable_fail",
    }
    return Change(case.case_id, old, new, outcomes[old.passed, new.passed])


# endregion measure


# region summarize
def summarize(items: Sequence[Measurement]) -> Totals:
    budget = Counter(item.budget for item in items)
    known = [item.tokens for item in items if item.tokens is not None]
    tokens = None if len(known) < len(items) else sum(known)
    return Totals(sum(item.passed for item in items), tokens, budget["exceeded"], budget["unknown"])


# endregion summarize


# region compare
def compare_versions(
    cases: Sequence[Case], baseline: Replay, candidate: Replay, *, token_limit: int
) -> Report:
    if token_limit < 0:
        raise ValueError("单题 token 上限不能为负数")
    before, after = comparable_results(cases, baseline, candidate)
    rows = tuple(
        compare_case(case, before[case.case_id], after[case.case_id], token_limit) for case in cases
    )
    return Report(
        baseline.prompt_version,
        candidate.prompt_version,
        baseline.corpus_version,
        baseline.dataset_version,
        baseline.model,
        baseline.settings_version,
        token_limit,
        rows,
        summarize([row.before for row in rows]),
        summarize([row.after for row in rows]),
    )


# endregion compare
