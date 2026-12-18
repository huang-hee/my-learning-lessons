from collections.abc import Sequence
from math import sqrt

from policies import Chunk, Query, Vector


# region shared
def _rank(scores: dict[str, float], limit: int) -> list[str]:
    return sorted(scores, key=lambda chunk_id: (-scores[chunk_id], chunk_id))[:limit]


def _cosine(left: Vector, right: Vector) -> float:
    dot = sum(a * b for a, b in zip(left, right, strict=True))
    norm_left = sqrt(sum(a * a for a in left))
    norm_right = sqrt(sum(b * b for b in right))
    if norm_left == 0 or norm_right == 0:
        return 0.0
    return dot / (norm_left * norm_right)


# endregion shared


# region keyword
def keyword_search(query: Query, chunks: Sequence[Chunk], limit: int) -> list[str]:
    return []


# endregion keyword


# region vector
def vector_search(query: Query, chunks: Sequence[Chunk], limit: int) -> list[str]:
    return []


# endregion vector


# region fuse
def fuse(rankings: Sequence[Sequence[str]], rank_constant: int = 60) -> list[str]:
    return []


# endregion fuse


# region rerank
def rerank(query: Query, candidates: Sequence[Chunk]) -> list[str]:
    return []


# endregion rerank


# region recall
def recall_at(ranking: Sequence[str], relevant: set[str], k: int) -> float:
    return 0.0


# endregion recall
