"""对照本次检索证据校验草稿，生成带引用的回答。"""

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from typing import Literal, TypedDict


# region inputs
@dataclass(frozen=True)
class Document:
    title: str
    text: str


@dataclass(frozen=True)
class Passage:
    key: str
    doc_id: str
    version: str
    section: str
    start: int
    end: int


@dataclass(frozen=True)
class Claim:
    key: str
    hit_id: str
    text: str


type Documents = Mapping[tuple[str, str], Document]
# endregion inputs


# region result
class Citation(TypedDict):
    doc_id: str
    title: str
    version: str
    section: str
    start: int
    end: int
    quote: str


type RefusalReason = Literal["no_evidence", "ambiguous"]


class Answer(TypedDict):
    status: Literal["answered", "refused"]
    answer: str | None
    reason: RefusalReason | None
    citations: list[Citation]


def refuse(reason: RefusalReason) -> Answer:
    return {"status": "refused", "answer": None, "reason": reason, "citations": []}


# endregion result


# region read-citation
def read_citation(documents: Documents, passage: Passage) -> Citation | None:
    doc = documents.get((passage.doc_id, passage.version))
    if doc is None or not 0 <= passage.start < passage.end <= len(doc.text):
        return None

    quote = doc.text[passage.start : passage.end]
    if not quote.strip():
        return None

    return {
        "doc_id": passage.doc_id,
        "title": doc.title,
        "version": passage.version,
        "section": passage.section,
        "start": passage.start,
        "end": passage.end,
        "quote": quote,
    }


# endregion read-citation


# region verified-citations
def verified_citations(documents: Documents, hits: Mapping[str, Passage]) -> dict[str, Citation]:
    citations: dict[str, Citation] = {}
    for hit_id, passage in hits.items():
        citation = read_citation(documents, passage)
        if citation is not None:
            citations[hit_id] = citation
    return citations


# endregion verified-citations


# region select-citations
def select_citations(
    keys: Sequence[str],
    hits: Mapping[str, Passage],
    verified: Mapping[str, Citation],
    claims: Sequence[Claim],
) -> list[Citation] | None:
    by_key = {claim.key: claim for claim in claims}
    if not keys or len(keys) != len(claims) or len(by_key) != len(keys) or set(by_key) != set(keys):
        return None

    citations: list[Citation] = []
    for key in keys:
        claim = by_key[key]
        citation = verified.get(claim.hit_id)
        if citation is None or hits[claim.hit_id].key != key or claim.text != citation["quote"]:
            return None
        citations.append(citation)
    return citations


# endregion select-citations


# region has-ambiguity
def has_ambiguity(
    keys: Sequence[str], hits: Mapping[str, Passage], verified: Mapping[str, Citation]
) -> bool:
    quotes: dict[str, set[str]] = {key: set() for key in keys}
    for hit_id, citation in verified.items():
        key = hits[hit_id].key
        if key in quotes:
            quotes[key].add(citation["quote"])
    return any(len(values) > 1 for values in quotes.values())


# endregion has-ambiguity


# region answer-question
def answer_question(
    keys: Sequence[str],
    documents: Documents,
    hits: Mapping[str, Passage],
    claims: Sequence[Claim],
) -> Answer:
    verified = verified_citations(documents, hits)
    selected = select_citations(keys, hits, verified, claims)
    if selected is None:
        return refuse("no_evidence")
    if has_ambiguity(keys, hits, verified):
        return refuse("ambiguous")

    return {
        "status": "answered",
        "answer": "\n".join(citation["quote"] for citation in selected),
        "reason": None,
        "citations": selected,
    }


# endregion answer-question
