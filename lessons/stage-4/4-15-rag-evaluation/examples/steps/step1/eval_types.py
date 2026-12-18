"""评测输入和报告字段，练习不改这个文件。"""

from dataclasses import dataclass
from typing import Literal, TypedDict

type EvidenceKey = tuple[str, str, str]  # doc_id、version、section
type Reason = Literal["no_evidence", "ambiguous"]


@dataclass(frozen=True)
class Case:
    id: str
    question: str
    relevant: frozenset[EvidenceKey]
    expected_refusal: Reason | None  # None 表示这题应作答


@dataclass(frozen=True)
class Source:
    title: str
    start: int
    text: str  # 章节正文，start 是它在整份文档中的起点


@dataclass(frozen=True)
class Citation:
    doc_id: str
    title: str
    version: str
    section: str
    start: int
    end: int
    quote: str


@dataclass(frozen=True)
class Answer:
    status: Literal["answered", "refused"]
    answer: str | None
    reason: Reason | None = None
    citations: tuple[Citation, ...] = ()


@dataclass(frozen=True)
class Observation:
    ranked: tuple[EvidenceKey, ...]
    result: Answer
    claim_support: tuple[bool, ...] | None = None  # 对这次回答的人工标注


class Rate(TypedDict):
    numerator: float
    denominator: int
    value: float | None


class Row(TypedDict):
    id: str
    question: str
    relevant: list[EvidenceKey]
    top_k: tuple[EvidenceKey, ...]
    expected_refusal: Reason | None
    status: Literal["answered", "refused"]
    answer: str | None
    reason: Reason | None
    recall: Rate
    citations: list[dict[str, object]]
    citations_valid: bool | None
    claim_support: tuple[bool, ...] | None
    faithfulness: Rate
    refusal_correct: bool | None


class Summary(TypedDict):
    recall_at_k: Rate
    valid_citation_rate: Rate
    faithfulness: Rate
    refusal_accuracy: Rate
    answer_coverage: Rate


class Report(TypedDict):
    k: int
    cases: list[Row]
    summary: Summary
