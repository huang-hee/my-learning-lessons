from collections.abc import Sequence
from math import fsum, sqrt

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
    terms = {term.casefold() for term in query.terms}
    scores: dict[str, float] = {}
    for chunk in chunks:
        count = len(terms & {term.casefold() for term in chunk.terms})
        if count > 0:
            scores[chunk.id] = count
    return _rank(scores, limit)


# endregion keyword


# region vector
def vector_search(query: Query, chunks: Sequence[Chunk], limit: int) -> list[str]:
    scores = {chunk.id: _cosine(query.vector, chunk.vector) for chunk in chunks}
    return _rank(scores, limit)


# endregion vector


# region fuse
def fuse(rankings: Sequence[Sequence[str]], rank_constant: int = 60) -> list[str]:
    contributions: dict[str, list[float]] = {}
    for ranking in rankings:
        for rank, chunk_id in enumerate(dict.fromkeys(ranking), start=1):
            contributions.setdefault(chunk_id, []).append(1 / (rank_constant + rank))
    scores = {chunk_id: fsum(values) for chunk_id, values in contributions.items()}
    return _rank(scores, len(scores))


# endregion fuse


# region rerank
def rerank(query: Query, candidates: Sequence[Chunk]) -> list[str]:
    phrases = ("入住明细", "行程单", "发票")
    cues = [phrase for phrase in phrases if phrase in query.text]

    def score(chunk: Chunk) -> int:
        return sum(cue in chunk.text for cue in cues)

    return [chunk.id for chunk in sorted(candidates, key=score, reverse=True)]


# endregion rerank


# region recall
def recall_at(ranking: Sequence[str], relevant: set[str], k: int) -> float:
    if not relevant:
        raise ValueError("这组查询没有可用于计算召回率的标注")
    matches = set(ranking[:k]) & relevant
    return len(matches) / len(relevant)


# endregion recall
