"""第 4 阶段共用的差旅知识库：片段、带标注的问题、离线算好的向量。

4.12、4.13 的演示和判题从这里读。只用标准库，不加载模型。
"""

import base64
import json
import sys
from array import array
from dataclasses import dataclass
from pathlib import Path

DATA = Path(__file__).resolve().parent / "data"


# region types
@dataclass(frozen=True)
class Chunk:
    id: str  # 文档 ID@版本#章名，例如 travel/expense-policy@v2#住宿标准
    kb_id: str
    doc_id: str
    version: str
    title: str
    section: str
    start: int  # 正文在 data/docs 原文件里的位置，左闭右开
    end: int
    text: str
    live: bool  # 是不是正在使用的版本

    @property
    def search_text(self) -> str:
        """算向量、建关键词索引用的文字：章名加正文。"""
        return f"{self.section}\n{self.text}"


@dataclass(frozen=True)
class Question:
    id: str
    kind: str
    kb_id: str
    text: str
    relevant: frozenset[str]  # 能回答它的片段 ID，空集表示库里没有答案


# endregion types


def load_chunks() -> list[Chunk]:
    rows = json.loads((DATA / "chunks.json").read_text(encoding="utf-8"))
    return [Chunk(**row) for row in rows]


def load_questions() -> list[Question]:
    rows = json.loads((DATA / "questions.json").read_text(encoding="utf-8"))
    return [Question(**{**row, "relevant": frozenset(row["relevant"])}) for row in rows]


# region decode
def decode_vector(text: str) -> tuple[float, ...]:
    """base64 → 一串 32 位浮点数，低位字节在前。"""
    numbers = array("f")
    numbers.frombytes(base64.b64decode(text))
    if sys.byteorder == "big":
        numbers.byteswap()
    return tuple(numbers)


# endregion decode


def load_vectors(group: str) -> dict[str, tuple[float, ...]]:
    """group 取 chunks、questions（加了检索前缀）或 questions_plain（没加前缀）。"""
    rows = json.loads((DATA / "embeddings.json").read_text(encoding="utf-8"))[group]
    return {row_id: decode_vector(text) for row_id, text in rows.items()}
