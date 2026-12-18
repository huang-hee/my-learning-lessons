from collections.abc import Sequence
from math import hypot, isfinite

type Vector = Sequence[float]
type Passage = tuple[str, Vector]
type Hit = tuple[str, float]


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
def top_k(query: Vector, passages: Sequence[Passage], k: int) -> list[Hit]:
    if k < 0:
        raise ValueError("k 不能为负数")
    if not passages:
        _unit(query)
    hits = [(passage_id, cosine_similarity(query, vector)) for passage_id, vector in passages]
    hits.sort(key=lambda hit: (-hit[1], hit[0]))
    return hits[:k]


# endregion search
