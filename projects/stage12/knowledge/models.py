from dataclasses import dataclass
from typing import Literal, TypedDict


@dataclass(frozen=True)
class Scope:
    tenant_id: str
    subject_id: str
    workspace_id: str

    @property
    def key(self) -> tuple[str, str, str]:
        return self.tenant_id, self.subject_id, self.workspace_id


@dataclass(frozen=True)
class Chunk:
    source_id: str
    title: str
    version: int
    chunk_id: str
    start: int
    end: int
    text: str


class Version(TypedDict):
    version: int
    chunkCount: int
    createdAt: str


class Document(TypedDict):
    sourceId: str
    title: str
    activeVersion: int
    versions: list[Version]


class DocumentVersion(TypedDict):
    sourceId: str
    title: str
    version: int
    text: str


class Citation(TypedDict):
    sourceId: str
    title: str
    version: int
    chunkId: str
    start: int
    end: int
    quote: str


class RetrievalResult(TypedDict):
    status: Literal["answered", "refused"]
    answer: str
    citations: list[Citation]


class SearchResult(RetrievalResult):
    answerId: str | None
    question: str


class NoteArguments(TypedDict):
    title: str
    content: str


class Plan(TypedDict):
    answerId: str
    question: str
    tool: Literal["save_note"]
    arguments: NoteArguments
    citations: list[Citation]
