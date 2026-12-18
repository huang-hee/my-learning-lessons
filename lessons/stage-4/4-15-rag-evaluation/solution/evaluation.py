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
    result = observation.result
    if result.status != "answered":
        return None
    if not result.citations:
        return False

    for citation in result.citations:
        key = (citation.doc_id, citation.version, citation.section)
        source = sources.get(key)
        if source is None or key not in top_k or citation.title != source.title:
            return False
        start = citation.start - source.start
        end = citation.end - source.start
        if not (0 <= start < end <= len(source.text)):
            return False
        if source.text[start:end] != citation.quote:
            return False
    return True


# endregion citations


# region review
def faithfulness(observation: Observation) -> Rate:
    if observation.result.status != "answered":
        return rate(0, 0)
    labels = observation.claim_support or ()
    return rate(sum(labels), len(labels))


def refusal_correct(case: Case, observation: Observation) -> bool | None:
    if case.expected_refusal is None:
        return None
    result = observation.result
    return result.status == "refused" and result.reason == case.expected_refusal


# endregion review


# region evaluate-case
def evaluate_case(
    case: Case, observation: Observation, sources: Mapping[EvidenceKey, Source], k: int
) -> Row:
    top_k = observation.ranked[:k]
    result = observation.result
    return {
        "id": case.id,
        "question": case.question,
        "relevant": sorted(case.relevant),
        "top_k": top_k,
        "expected_refusal": case.expected_refusal,
        "status": result.status,
        "answer": result.answer,
        "reason": result.reason,
        "recall": recall_at_k(case.relevant, observation.ranked, k),
        "citations": [asdict(citation) for citation in result.citations],
        "citations_valid": citations_valid(observation, top_k, sources),
        "claim_support": observation.claim_support if result.status == "answered" else None,
        "faithfulness": faithfulness(observation),
        "refusal_correct": refusal_correct(case, observation),
    }


# endregion evaluate-case


# region summarize
def summarize(rows: Sequence[Row]) -> Summary:
    recalls = [value for row in rows if (value := row["recall"]["value"]) is not None]
    citations = [value for row in rows if (value := row["citations_valid"]) is not None]
    refusals = [value for row in rows if (value := row["refusal_correct"]) is not None]
    answerable = [row for row in rows if row["expected_refusal"] is None]

    return {
        "recall_at_k": rate(sum(recalls), len(recalls)),
        "valid_citation_rate": rate(sum(citations), len(citations)),
        "faithfulness": rate(
            sum(row["faithfulness"]["numerator"] for row in rows),
            sum(row["faithfulness"]["denominator"] for row in rows),
        ),
        "refusal_accuracy": rate(sum(refusals), len(refusals)),
        "answer_coverage": rate(
            sum(row["status"] == "answered" for row in answerable), len(answerable)
        ),
    }


# endregion summarize


# region report
def build_report(
    cases: Sequence[Case],
    observations: Mapping[str, Observation],
    sources: Mapping[EvidenceKey, Source],
    k: int,
) -> Report:
    if k < 1:
        raise ValueError("k 必须大于 0")
    case_ids = {case.id for case in cases}
    if len(case_ids) != len(cases) or case_ids != observations.keys():
        raise ValueError("题目 ID 必须唯一，且与回放记录一一对应")

    rows = [evaluate_case(case, observations[case.id], sources, k) for case in cases]
    return {"k": k, "cases": rows, "summary": summarize(rows)}


# endregion report
