"""保留原文坐标的 Markdown 切分练习。"""

from dataclasses import dataclass
from io import StringIO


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


# region parse-sections
def parse_sections(text: str) -> list[Section]:
    starts: list[tuple[int, str | None]] = [(0, None)]
    offset = 0
    in_fence = False

    for line in StringIO(text, newline="\n"):
        start = offset
        offset += len(line)
        content = line.rstrip("\r\n")
        if content.startswith("```") and "`" not in content[3:]:
            if not in_fence or not content[3:].strip():
                in_fence = not in_fence
            continue
        if in_fence:
            continue

        hashes, separator, title = line.partition(" ")
        if separator and 1 <= len(hashes) <= 6 and hashes == "#" * len(hashes) and title.strip():
            starts.append((start, title.strip()))

    ends = [start for start, _ in starts[1:]] + [len(text)]
    return [
        Section(title=title, start=start, end=end)
        for (start, title), end in zip(starts, ends, strict=True)
        if start < end
    ]


# endregion parse-sections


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
