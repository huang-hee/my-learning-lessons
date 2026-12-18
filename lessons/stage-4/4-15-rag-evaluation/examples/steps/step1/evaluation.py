"""从固定题集与回放记录计算可复算的报告。"""

from collections.abc import Mapping, Sequence
from dataclasses import asdict

from eval_types import Case, EvidenceKey, Observation, Rate, Report, Row, Source, Summary


# region recall
def rate(numerator: float, denominator: int) -> Rate:
    return {
        "numerator": numerator,
        "denominator": denominator,
        "value": numerator / denominator if denominator else None,
    }


def recall_at_k(relevant: frozenset[EvidenceKey], ranked: Sequence[EvidenceKey], k: int) -> Rate:
    if k < 1:
        raise ValueError("k 必须大于 0")
    hits = relevant.intersection(ranked[:k])
    return rate(len(hits), len(relevant))


# endregion recall


# region citations
def citations_valid(
    observation: Observation, top_k: Sequence[EvidenceKey], sources: Mapping[EvidenceKey, Source]
) -> bool | None:
    return None


# endregion citations


# region review
def faithfulness(observation: Observation) -> Rate:
    return rate(0, 1)


def refusal_correct(case: Case, observation: Observation) -> bool | None:
    return None


# endregion review


# region evaluate-case
def evaluate_case(
    case: Case, observation: Observation, sources: Mapping[EvidenceKey, Source], k: int
) -> Row:
    return {
        "id": case.id,
        "question": case.question,
        "relevant": [],
        "top_k": (),
        "expected_refusal": case.expected_refusal,
        "status": observation.result.status,
        "answer": observation.result.answer,
        "reason": observation.result.reason,
        "recall": rate(0, 1),
        "citations": [asdict(citation) for citation in observation.result.citations],
        "citations_valid": None,
        "claim_support": None,
        "faithfulness": rate(0, 1),
        "refusal_correct": None,
    }


# endregion evaluate-case


# region summarize
def summarize(rows: Sequence[Row]) -> Summary:
    return {
        "recall_at_k": rate(0, 1),
        "valid_citation_rate": rate(0, 1),
        "faithfulness": rate(0, 1),
        "refusal_accuracy": rate(0, 1),
        "answer_coverage": rate(0, 1),
    }


# endregion summarize


# region report
def build_report(
    cases: Sequence[Case],
    observations: Mapping[str, Observation],
    sources: Mapping[EvidenceKey, Source],
    k: int,
) -> Report:
    return {"k": k, "cases": [], "summary": summarize([])}


# endregion report
