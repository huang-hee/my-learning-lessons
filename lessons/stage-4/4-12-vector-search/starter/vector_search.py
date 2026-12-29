from collections.abc import Sequence
from dataclasses import dataclass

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
def cosine_similarity(left: Vector, right: Vector) -> float:
    return 0.0


# endregion similarity


# region search
def top_k(query: Vector, passages: Sequence[Passage], k: int, kb_id: str) -> list[Hit]:
    return []


# endregion search
