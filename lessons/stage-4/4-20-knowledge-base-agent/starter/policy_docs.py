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
    # TODO：按课文实现这一段。
    return []
