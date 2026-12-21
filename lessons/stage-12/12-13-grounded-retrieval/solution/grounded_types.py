"""摄取流水线给检索方的数据，以及问答返回的数据形状。"""

from collections.abc import Mapping
from dataclasses import dataclass
from typing import Literal, TypedDict

type Scope = tuple[str, str]  # (workspaceId, knowledgeBaseId)
type ActiveVersions = Mapping[tuple[Scope, str], int]


@dataclass(frozen=True)
class Chunk:
    chunk_id: str
    start: int
    end: int


@dataclass(frozen=True)
class Source:
    scope: Scope
    source_id: str
    version: int
    title: str
    text: str
    chunks: tuple[Chunk, ...]


@dataclass(frozen=True)
class Candidate:
    source: Source
    chunk: Chunk

    @property
    def key(self) -> tuple[str, int, str]:
        return self.source.source_id, self.source.version, self.chunk.chunk_id

    @property
    def text(self) -> str:
        return self.source.text[self.chunk.start : self.chunk.end]


class Citation(TypedDict):
    sourceId: str
    version: int
    chunkId: str
    start: int
    end: int
    quote: str
    title: str


class Answer(TypedDict):
    status: Literal["answered", "refused"]
    answer: str | None
    reason: Literal["no_evidence", "ambiguous"] | None
    citations: list[Citation]
