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


# region pairing
def pair_results(
    cases: list[Case],
    baseline: list[Observation],
    candidate: list[Observation],
) -> list[Pair]:
    if not cases:
        raise ValueError("评测集不能为空")

    ids = {case["id"] for case in cases}
    if len(ids) != len(cases):
        raise ValueError("评测集包含重复样本 ID")

    groups = {case["expected_chunk"] is None for case in cases}
    if groups != {True, False}:
        raise ValueError("评测集必须同时包含应作答题和应拒答题")

    before = index_results(baseline, ids, "基线")
    after = index_results(candidate, ids, "候选")
    return [(case, before[case["id"]], after[case["id"]]) for case in cases]


def index_results(
    rows: list[Observation],
    expected_ids: set[str],
    label: str,
) -> dict[str, Observation]:
    indexed = {row["id"]: row for row in rows}
    if len(indexed) != len(rows):
        raise ValueError(f"{label}包含重复样本 ID")

    missing = sorted(expected_ids - indexed.keys())
    extra = sorted(indexed.keys() - expected_ids)
    if missing or extra:
        raise ValueError(f"{label}样本覆盖不一致：缺失 {missing}，多出 {extra}")
    return indexed


# endregion pairing


# region metrics
def score(rows: list[ScoredRow]) -> Metrics:
    answerable = [(case, run) for case, run in rows if case["expected_chunk"] is not None]
    unanswerable = [run for case, run in rows if case["expected_chunk"] is None]
    total_cost = sum(run["cost_micros"] for _, run in rows)

    return {
        "hit_at_2": rate(
            [case["expected_chunk"] in run["retrieved"][:TOP_K] for case, run in answerable]
        ),
        "correct_refusal": rate([run["status"] == "refused" for run in unanswerable]),
        "false_refusal": rate([run["status"] == "refused" for _, run in answerable]),
        "cost": {
            "total_micros": total_cost,
            "average_micros": total_cost / len(rows),
        },
    }


def rate(flags: list[bool]) -> Rate:
    hits = sum(flags)
    return {"hits": hits, "total": len(flags), "rate": hits / len(flags)}


# endregion metrics


# region compare
def evaluate(
    cases: list[Case],
    baseline: list[Observation],
    candidate: list[Observation],
) -> Report:
    pairs = pair_results(cases, baseline, candidate)
    before = score([(case, run) for case, run, _ in pairs])
    after = score([(case, run) for case, _, run in pairs])

    regressions = []
    if after["hit_at_2"]["hits"] < before["hit_at_2"]["hits"]:
        regressions.append("hit_at_2")
    if after["correct_refusal"]["hits"] < before["correct_refusal"]["hits"]:
        regressions.append("correct_refusal")
    if after["false_refusal"]["hits"] > before["false_refusal"]["hits"]:
        regressions.append("false_refusal")
    if after["cost"]["total_micros"] > before["cost"]["total_micros"]:
        regressions.append("cost")

    return {"baseline": before, "candidate": after, "rows": pairs, "regressions": regressions}


# endregion compare
