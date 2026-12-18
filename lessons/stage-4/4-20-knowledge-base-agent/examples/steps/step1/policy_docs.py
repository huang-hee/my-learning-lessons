"""将教学 Markdown 的段落映射回原文。"""

import re
from dataclasses import dataclass

HEADING = re.compile(r"(#{1,2})[ \t]+(.+)")
FENCE = re.compile(r" {0,3}(`{3,}|~{3,})(.*)")


@dataclass(frozen=True)
class Document:
    kb_id: str
    doc_id: str
    title: str
    version: int
    markdown: str


@dataclass(frozen=True)
class Chunk:
    document: Document
    section: str
    start: int
    end: int

    @property
    def quote(self) -> str:
        return self.document.markdown[self.start : self.end]


def split_markdown(document: Document) -> list[Chunk]:
    """用 H2 标记章节，以空行隔段，跳过 H1 和围栏内容。"""
    chunks: list[Chunk] = []
    section = "正文"
    paragraph_start: int | None = None
    fence: str | None = None
    offset = 0

    def flush(end: int) -> None:
        nonlocal paragraph_start
        if paragraph_start is not None:
            text = document.markdown[paragraph_start:end]
            start = paragraph_start + len(text) - len(text.lstrip())
            end = paragraph_start + len(text.rstrip())
            if start < end:
                chunks.append(Chunk(document, section, start, end))
        paragraph_start = None

    for raw in document.markdown.splitlines(keepends=True):
        line = raw.rstrip("\r\n")
        boundary = FENCE.fullmatch(line)
        if fence is not None:
            if boundary:
                marker, info = boundary.groups()
                if marker[0] == fence[0] and len(marker) >= len(fence) and not info.strip():
                    fence = None
        elif boundary:
            flush(offset)
            fence = boundary[1]
        elif heading := HEADING.fullmatch(line):
            flush(offset)
            if heading[1] == "##":
                section = heading[2].strip()
        elif not line.strip():
            flush(offset)
        elif paragraph_start is None:
            paragraph_start = offset
        offset += len(raw)

    flush(offset)
    return chunks
