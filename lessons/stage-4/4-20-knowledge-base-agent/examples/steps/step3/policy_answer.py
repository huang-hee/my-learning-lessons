"""只对一条明确的已检索证据摘录原文。"""

from typing import Literal, TypedDict

from policy_docs import Chunk

Reason = Literal["no_evidence", "ambiguous"]


class Citation(TypedDict):
    doc_id: str
    title: str
    version: int
    section: str
    start: int
    end: int
    quote: str


class Answer(TypedDict):
    status: Literal["answered", "refused"]
    answer: str | None
    reason: Reason | None
    citations: list[Citation]


def refuse(reason: Reason) -> Answer:
    return {"status": "refused", "answer": None, "reason": reason, "citations": []}


def cite(chunk: Chunk) -> Citation:
    doc = chunk.document
    return {
        "doc_id": doc.doc_id,
        "title": doc.title,
        "version": doc.version,
        "section": chunk.section,
        "start": chunk.start,
        "end": chunk.end,
        "quote": chunk.quote,
    }


def answer_question(question: str, candidates: list[Chunk]) -> Answer:
    # TODO：按课文实现这一段。
    return refuse("no_evidence")
