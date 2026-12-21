"""对同一份标注评测集比较两次 RAG 运行。"""

from typing import Literal, TypedDict

TOP_K = 2


class Case(TypedDict):
    id: str
    question: str
    expected_chunk: str | None


class Observation(TypedDict):
    id: str
    retrieved: list[str]
    status: Literal["answered", "refused"]
    cost_micros: int


type Pair = tuple[Case, Observation, Observation]
type ScoredRow = tuple[Case, Observation]


class Rate(TypedDict):
    hits: int
    total: int
    rate: float


class Cost(TypedDict):
    total_micros: int
    average_micros: float


class Metrics(TypedDict):
    hit_at_2: Rate
    correct_refusal: Rate
    false_refusal: Rate
    cost: Cost


class Report(TypedDict):
    baseline: Metrics
    candidate: Metrics
    rows: list[Pair]
    regressions: list[str]


def pair_results(
    cases: list[Case],
    baseline: list[Observation],
    candidate: list[Observation],
) -> list[Pair]:
    # TODO：按样本 ID 严格配对并检查覆盖。
    return list(zip(cases, baseline, candidate, strict=False))


def score(rows: list[ScoredRow]) -> Metrics:
    # TODO：分别统计两组样本的命中、拒答与成本。
    empty: Rate = {"hits": 0, "total": 0, "rate": 0.0}
    return {
        "hit_at_2": empty,
        "correct_refusal": empty,
        "false_refusal": empty,
        "cost": {"total_micros": 0, "average_micros": 0.0},
    }


def evaluate(
    cases: list[Case],
    baseline: list[Observation],
    candidate: list[Observation],
) -> Report:
    pairs = pair_results(cases, baseline, candidate)
    before = score([(case, run) for case, run, _ in pairs])
    after = score([(case, run) for case, _, run in pairs])
    # TODO：列出候选版本里退化的指标。
    return {"baseline": before, "candidate": after, "rows": pairs, "regressions": []}
