"""保留原文坐标的 Markdown 切分练习。"""

from dataclasses import dataclass


# region records
@dataclass(frozen=True)
class Document:
    doc_id: str
    version: str
    source: str
    text: str


@dataclass(frozen=True)
class Section:
    title: str | None
    start: int
    end: int


@dataclass(frozen=True)
class Chunk:
    doc_id: str
    version: str
    source: str
    section: str | None
    start: int
    end: int
    text: str


# endregion records


def parse_sections(text: str) -> list[Section]:
    return []


# region make-chunk
def _make_chunk(doc: Document, start: int, end: int, section: str | None) -> Chunk:
    return Chunk(
        doc_id=doc.doc_id,
        version=doc.version,
        source=doc.source,
        section=section,
        start=start,
        end=end,
        text=doc.text[start:end],
    )


# endregion make-chunk


def split_windows(doc: Document, *, size: int, overlap: int = 0) -> list[Chunk]:
    return []


def split_by_section(doc: Document, *, size: int) -> list[Chunk]:
    return []
