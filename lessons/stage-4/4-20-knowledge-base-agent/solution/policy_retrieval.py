"""以字面词项和本地主题向量构建两路排名。"""

import math
import re

from policy_docs import Chunk

# 一行一个向量维度。同一行覆盖制度标题、条款编号和常用问法。
TOPICS = (
    ("住宿标准", "住宿上限", "酒店限额", "住店最多", "过夜能报多少", "travel-07"),
    ("高铁席别", "高铁能报哪种座位", "高铁坐什么舱", "transport-02"),
    ("报销期限", "回来多久报账", "报销最晚什么时候", "expense-15"),
    ("审批金额", "多少钱要财务审批", "finance-03"),
)
WORD = re.compile(r"[a-z0-9]+(?:-[a-z0-9]+)*")
HAN = re.compile(r"[\u3400-\u9fff]+")
QUERY_SEPARATOR = re.compile(r"以及|和|[、，,；;]")
RRF_OFFSET = 60


def lexical_terms(text: str) -> set[str]:
    """保留编号，对汉字连续片段取相邻两字作词项。"""
    words = set(WORD.findall(text.casefold()))
    for run in HAN.findall(text):
        words.update(run[index : index + 2] for index in range(len(run) - 1))
    return words


def topic_vector(text: str) -> tuple[int, ...]:
    """出现任一别名就将对应维度置为 1。"""
    text = text.casefold()
    words = set(WORD.findall(text))
    return tuple(
        int(any(alias in words if alias.isascii() else alias in text for alias in group))
        for group in TOPICS
    )


def question_topics(question: str) -> set[int]:
    """只接受约定问法；保留多个已识别主题供拒答判断。"""
    parts = [part.strip().strip("？?！!。") for part in QUERY_SEPARATOR.split(question.casefold())]
    matches = [{index for index, group in enumerate(TOPICS) if part in group} for part in parts]
    if not all(matches):
        return set()
    return set().union(*matches)


def cosine(left: tuple[int, ...], right: tuple[int, ...]) -> float:
    denominator = math.sqrt(sum(left) * sum(right))
    if not denominator:
        return 0.0
    return sum(a * b for a, b in zip(left, right, strict=True)) / denominator


def chunk_key(chunk: Chunk) -> tuple[str, str, int, int, int]:
    doc = chunk.document
    return doc.kb_id, doc.doc_id, doc.version, chunk.start, chunk.end


def rank(question: str, chunks: list[Chunk], *, limit: int = 5) -> list[Chunk]:
    """用两路各自的名次计分，每条正分候选最多返回一次。"""
    query_terms = lexical_terms(question)
    query_vector = topic_vector(question)
    candidates = {chunk_key(chunk): chunk for chunk in chunks}
    lexical: list[tuple[float, tuple[str, str, int, int, int]]] = []
    semantic: list[tuple[float, tuple[str, str, int, int, int]]] = []
    for key, chunk in candidates.items():
        text = f"{chunk.section}\n{chunk.quote}"
        overlap = len(query_terms & lexical_terms(text))
        proximity = cosine(query_vector, topic_vector(text))
        if overlap:
            lexical.append((overlap, key))
        if proximity:
            semantic.append((proximity, key))

    fusion: dict[tuple[str, str, int, int, int], float] = {}
    for hits in (lexical, semantic):
        sorted_hits = sorted(hits, key=lambda hit: (-hit[0], hit[1]))
        for position, (_, key) in enumerate(sorted_hits, start=1):
            fusion[key] = fusion.get(key, 0.0) + 1 / (RRF_OFFSET + position)
    ordered = sorted(fusion, key=lambda key: (-fusion[key], key))
    return [candidates[key] for key in ordered[: max(0, limit)]]
