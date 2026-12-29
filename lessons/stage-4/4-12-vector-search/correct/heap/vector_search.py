import heapq
from collections.abc import Sequence
from dataclasses import dataclass
from math import fsum, isnan, sqrt

type Vector = Sequence[float]
type Hit = tuple[str, float]


@dataclass(frozen=True)
class Passage:
    chunk_id: str
    kb_id: str
    vector: Vector


def _length(vector: Vector) -> float:
    length = sqrt(fsum(value**2 for value in vector))
    if isnan(length) or length in (0, float("inf")):
        raise ValueError(f"这个向量没有方向：{list(vector)[:4]}")
    return length


def cosine_similarity(left: Vector, right: Vector) -> float:
    if len(left) != len(right):
        raise ValueError(f"维度不同：{len(left)} 和 {len(right)}")
    lengths = _length(left) * _length(right)
    return fsum(left[index] * right[index] for index in range(len(left))) / lengths


def top_k(query: Vector, passages: Sequence[Passage], k: int, kb_id: str) -> list[Hit]:
    _length(query)
    if k < 0:
        raise ValueError(f"k 是 {k}")
    scored: list[tuple[float, str]] = []
    for passage in passages:
        if passage.kb_id != kb_id:
            continue
        scored.append((-cosine_similarity(query, passage.vector), passage.chunk_id))
    return [(chunk_id, -score) for score, chunk_id in heapq.nsmallest(k, scored)]
