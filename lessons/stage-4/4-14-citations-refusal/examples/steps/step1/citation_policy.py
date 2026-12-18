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


# region answer-question
def answer_question(
    keys: Sequence[str],
    documents: Documents,
    hits: Mapping[str, Passage],
    claims: Sequence[Claim],
) -> Answer:
    return refuse("no_evidence")


# endregion answer-question
