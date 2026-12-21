"""在已授权的知识库中找活动版本，生成可回读原文的回答。"""

import re
from collections.abc import Callable, Mapping, Sequence
from math import sqrt
from typing import Literal

from grounded_types import ActiveVersions, Answer, Candidate, Citation, Scope, Source

TOKEN_PATTERN = re.compile(r"[a-z0-9]+(?:-[a-z0-9]+)*|[\u4e00-\u9fff]+")
FEATURE_TERMS = {
    "lodging": ("住宿", "酒店", "住店", "宾馆", "下榻"),
    "rental": ("租车", "车辆租赁"),
    "limit": ("上限", "最高", "最多", "限额"),
    "night": ("每晚", "一晚"),
    "day": ("每天", "一天"),
}
QUESTION = re.compile(
    r"(?P<city>上海|深圳|杭州|北京)(?P<item>住宿|酒店|住店|宾馆|租车)"
    r"(?P<period>每晚|一晚|每天|一天)(?:上限|最高|最多|限额)(?:是)?多少(?:元)?[？?]?"
)
CLAUSE = re.compile(
    r"(?:第 [0-9.]+ 条 )?(?P<city>上海|深圳|杭州|北京)(?P<item>住宿|租车)"
    r"(?P<period>每晚|每天)(?:上限|限额)\s*(?P<amount>[0-9]{1,8})\s*元"
    r"(?:。超出部分须补充说明)?。?"
)
TOPIC = {
    "住宿": "住宿",
    "酒店": "住宿",
    "住店": "住宿",
    "宾馆": "住宿",
    "租车": "租车",
}
PERIOD = {"每晚": "每晚", "一晚": "每晚", "每天": "每天", "一天": "每天"}


# region active-candidates
def select_candidates(
    scope: Scope, sources: Sequence[Source], active: ActiveVersions
) -> list[Candidate]:
    return [
        Candidate(source, chunk)
        for source in sources
        if source.scope == scope and active.get((scope, source.source_id)) == source.version
        for chunk in source.chunks
    ]


# endregion active-candidates


# region scores
def lexical_terms(text: str) -> set[str]:
    terms = set()
    for token in TOKEN_PATTERN.findall(text.lower()):
        if token.isascii():
            terms.add(token)
        else:
            terms.update(token[index : index + 2] for index in range(len(token) - 1))
    return terms


def semantic_features(text: str) -> set[str]:
    return {
        feature
        for feature, expressions in FEATURE_TERMS.items()
        if any(expression in text for expression in expressions)
    }


def cosine(left: set[str], right: set[str]) -> float:
    if not left or not right:
        return 0.0
    return len(left & right) / sqrt(len(left) * len(right))


# endregion scores


# region fusion
def rank_channel(candidates: Sequence[Candidate], score: Callable[[str], float]) -> list[Candidate]:
    scored = [(score(candidate.text), candidate) for candidate in candidates]
    positive = [(value, candidate) for value, candidate in scored if value > 0]
    return [
        candidate for _, candidate in sorted(positive, key=lambda item: (-item[0], item[1].key))
    ]


def rank_candidates(question: str, candidates: Sequence[Candidate]) -> list[Candidate]:
    terms = lexical_terms(question)
    features = semantic_features(question)
    lexical = rank_channel(candidates, lambda text: len(terms & lexical_terms(text)))
    semantic = rank_channel(candidates, lambda text: cosine(features, semantic_features(text)))
    fused: dict[tuple[str, int, str], float] = {}
    by_key = {candidate.key: candidate for candidate in candidates}
    for channel in (lexical, semantic):
        for rank, candidate in enumerate(channel, start=1):
            fused[candidate.key] = fused.get(candidate.key, 0.0) + 1 / (60 + rank)
    return [by_key[key] for key in sorted(fused, key=lambda key: (-fused[key], key))]


# endregion fusion


# region make-citation
def make_citation(candidate: Candidate) -> Citation:
    source, chunk = candidate.source, candidate.chunk
    return {
        "sourceId": source.source_id,
        "version": source.version,
        "chunkId": chunk.chunk_id,
        "start": chunk.start,
        "end": chunk.end,
        "quote": candidate.text,
        "title": source.title,
    }


# endregion make-citation


# region resolve-citation
def resolve_citation(
    scope: Scope, sources: Sequence[Source], citation: Mapping[str, object]
) -> str | None:
    positions = (citation.get("version"), citation.get("start"), citation.get("end"))
    if any(type(value) is not int for value in positions):
        return None
    for source in sources:
        if (source.scope, source.source_id, source.version) != (
            scope,
            citation.get("sourceId"),
            citation.get("version"),
        ):
            continue
        for chunk in source.chunks:
            valid_range = 0 <= chunk.start < chunk.end <= len(source.text)
            if chunk.chunk_id == citation.get("chunkId") and valid_range:
                candidate = Candidate(source, chunk)
                if make_citation(candidate) == citation:
                    return candidate.text
    return None


# endregion resolve-citation


# region evidence
def evidence_amount(question: re.Match[str], text: str) -> str | None:
    clause = CLAUSE.fullmatch(text)
    if clause is None:
        return None
    asked = question["city"], TOPIC[question["item"]], PERIOD[question["period"]]
    found = clause["city"], clause["item"], clause["period"]
    if asked == found:
        return str(int(clause["amount"]))
    return None


# endregion evidence


# region answer
def answer_question(
    question: str, scope: Scope, sources: Sequence[Source], active: ActiveVersions
) -> Answer:
    match = QUESTION.fullmatch(question.strip())
    if match is None:
        return refuse()
    ranked = rank_candidates(question, select_candidates(scope, sources, active))
    evidence: dict[str, Candidate] = {}
    for candidate in ranked:
        amount = evidence_amount(match, candidate.text)
        if amount is not None:
            evidence.setdefault(amount, candidate)

    if not evidence:
        return refuse()
    if len(evidence) > 1:
        return refuse("ambiguous")

    amount, candidate = next(iter(evidence.items()))
    subject = f"{match['city']}{TOPIC[match['item']]}{PERIOD[match['period']]}"
    return {
        "status": "answered",
        "answer": f"{subject}上限 {amount} 元。",
        "reason": None,
        "citations": [make_citation(candidate)],
    }


# endregion answer


def refuse(reason: Literal["no_evidence", "ambiguous"] = "no_evidence") -> Answer:
    return {
        "status": "refused",
        "answer": None,
        "reason": reason,
        "citations": [],
    }
