"""运行固定用例，分别观察检索、摘录、引用和拒答。"""

import json
from collections.abc import Callable, Sequence
from dataclasses import asdict, dataclass

from policy_answer import Answer, Reason, answer_question, cite
from policy_docs import Chunk, split_markdown
from policy_retrieval import rank
from samples import DOCUMENTS

SourceKey = tuple[str, int, str]


@dataclass(frozen=True)
class Case:
    kb_id: str
    question: str
    source: SourceKey | None
    quote: str | None
    refusal: Reason | None = None


CASES = (
    Case(
        "travel",
        "过夜能报多少？",
        ("expense-policy", 2, "住宿标准（TRAVEL-07）"),
        "住宿每晚最高报销 650 元。",
    ),
    Case(
        "travel",
        "TRANSPORT-02",
        ("transport-policy", 1, "高铁席别（TRANSPORT-02）"),
        "高铁只可报销二等座。",
    ),
    Case(
        "travel",
        "回来多久报账？",
        ("expense-policy", 2, "报销期限"),
        "出差结束后 15 个自然日内提交报销。",
    ),
    Case(
        "finance",
        "多少钱要财务审批？",
        ("expense-policy", 1, "审批金额"),
        "单笔超过 3000 元须财务主管审批。",
    ),
    Case("travel", "审批金额", None, None, "no_evidence"),
    Case("travel", "住宿标准和高铁席别？", None, None, "ambiguous"),
    Case("travel", "住店最多能不能报洗衣费？", None, None, "no_evidence"),
)


@dataclass(frozen=True)
class Result:
    question: str
    retrieved: list[SourceKey]
    recall: bool | None
    quote_match: bool | None
    citation_valid: bool | None
    correct_refusal: bool | None


def source_key(chunk: Chunk) -> SourceKey:
    return chunk.document.doc_id, chunk.document.version, chunk.section


def evaluate(
    cases: Sequence[Case],
    retrieve: Callable[[Case], list[Chunk]],
    generate: Callable[[str, list[Chunk]], Answer] = answer_question,
    *,
    k: int = 3,
) -> dict[str, object]:
    rows: list[Result] = []
    for case in cases:
        candidates = retrieve(case)[: max(0, k)]
        sources = [source_key(chunk) for chunk in candidates]
        result = generate(case.question, candidates.copy())
        recall = case.source in sources if case.source is not None else None
        quote_match = None
        citation_valid = None
        correct_refusal = None
        if case.refusal is None:
            answered = result["status"] == "answered" and result["reason"] is None
            quote_match = answered and result["answer"] == case.quote
            citation_valid = (
                answered
                and bool(result["citations"])
                and all(
                    citation["quote"] == result["answer"]
                    and any(citation == cite(chunk) for chunk in candidates)
                    for citation in result["citations"]
                )
            )
        else:
            correct_refusal = (
                result["status"] == "refused"
                and result["reason"] == case.refusal
                and result["answer"] is None
                and not result["citations"]
            )
        rows.append(
            Result(case.question, sources, recall, quote_match, citation_valid, correct_refusal)
        )

    return {
        "k": k,
        "rows": [asdict(row) for row in rows],
        "recall": ratio([row.recall for row in rows]),
        "quote_match": ratio([row.quote_match for row in rows]),
        "citation_valid": ratio([row.citation_valid for row in rows]),
        "correct_refusal": ratio([row.correct_refusal for row in rows]),
    }


def ratio(values: Sequence[bool | None]) -> dict[str, int | float | None]:
    checked = [value for value in values if value is not None]
    hits = sum(checked)
    return {"hits": hits, "total": len(checked), "rate": hits / len(checked) if checked else None}


def retrieve_sample(case: Case) -> list[Chunk]:
    latest = {
        (doc.kb_id, doc.doc_id): doc
        for doc in sorted(DOCUMENTS, key=lambda doc: doc.version)
        if doc.kb_id == case.kb_id
    }
    return rank(case.question, [chunk for doc in latest.values() for chunk in split_markdown(doc)])


if __name__ == "__main__":
    print(json.dumps(evaluate(CASES, retrieve_sample), ensure_ascii=False, indent=2))
