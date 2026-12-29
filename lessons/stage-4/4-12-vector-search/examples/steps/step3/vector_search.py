from collections.abc import Sequence
from dataclasses import dataclass
from math import hypot, isfinite

type Vector = Sequence[float]
type Hit = tuple[str, float]


# region types
@dataclass(frozen=True)
class Passage:
    chunk_id: str
    kb_id: str
    vector: Vector


# endregion types


# region similarity
def _unit(vector: Vector) -> tuple[float, ...]:
    if not vector or not all(isfinite(value) for value in vector):
        raise ValueError("向量必须非空，且坐标必须是有限数")
    scale = max(abs(value) for value in vector)
    if scale == 0:
        raise ValueError("零向量没有方向")
    scaled = tuple(value / scale for value in vector)
    length = hypot(*scaled)
    return tuple(value / length for value in scaled)


def cosine_similarity(left: Vector, right: Vector) -> float:
    if len(left) != len(right):
        raise ValueError("两个向量的维度必须一致")
    score = sum(a * b for a, b in zip(_unit(left), _unit(right), strict=True))
    return max(-1.0, min(1.0, score))


# endregion similarity


# region search
def top_k(query: Vector, passages: Sequence[Passage], k: int, kb_id: str) -> list[Hit]:
    if k < 0:
        raise ValueError("k 不能为负数")
    _unit(query)
    hits = [
        (passage.chunk_id, cosine_similarity(query, passage.vector))
        for passage in passages
        if passage.kb_id == kb_id
    ]
    hits.sort(key=lambda hit: (-hit[1], hit[0]))
    return hits[:k]


# endregion search
