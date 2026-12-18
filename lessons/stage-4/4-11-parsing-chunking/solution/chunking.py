"""保留原文坐标的 Markdown 切分练习。"""

from collections.abc import Iterator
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


# region window-spans
def _window_spans(start: int, end: int, size: int, overlap: int = 0) -> Iterator[tuple[int, int]]:
    for position in range(start, end, size - overlap):
        stop = min(position + size, end)
        yield position, stop
        if stop == end:
            break


# endregion window-spans


# region split-windows
def split_windows(doc: Document, *, size: int, overlap: int = 0) -> list[Chunk]:
    if not 0 <= overlap < size:
        raise ValueError("必须满足 0 <= overlap < size")

    sections = iter(parse_sections(doc.text))
    current = next(sections, None)
    chunks = []
    for start, end in _window_spans(0, len(doc.text), size, overlap):
        while current is not None and current.end <= start:
            current = next(sections, None)
        title = current.title if current is not None and end <= current.end else None
        chunks.append(_make_chunk(doc, start, end, title))
    return chunks


# endregion split-windows


# region split-sections
def split_by_section(doc: Document, *, size: int) -> list[Chunk]:
    if size <= 0:
        raise ValueError("size 必须大于 0")

    chunks = []
    for section in parse_sections(doc.text):
        for start, end in _window_spans(section.start, section.end, size):
            chunks.append(_make_chunk(doc, start, end, section.title))
    return chunks


# endregion split-sections
