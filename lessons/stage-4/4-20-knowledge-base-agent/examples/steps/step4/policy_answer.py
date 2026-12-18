"""只对一条明确的已检索证据摘录原文。"""

from typing import Literal, TypedDict

from policy_docs import Chunk
from policy_retrieval import chunk_key, question_topics, topic_vector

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
    topics = question_topics(question)
    if len(topics) > 1:
        return refuse("ambiguous")
    if not topics:
        return refuse("no_evidence")
    topic = next(iter(topics))
    evidence = {
        chunk_key(chunk): chunk
        for chunk in candidates
        if chunk.quote.strip() and topic_vector(chunk.section)[topic]
    }
    if not evidence:
        return refuse("no_evidence")
    if len(evidence) > 1:
        return refuse("ambiguous")
    chunk = next(iter(evidence.values()))
    return {"status": "answered", "answer": chunk.quote, "reason": None, "citations": [cite(chunk)]}
