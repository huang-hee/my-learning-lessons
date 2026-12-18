from collections.abc import Sequence

type Vector = Sequence[float]
type Passage = tuple[str, Vector]
type Hit = tuple[str, float]


# region similarity
def cosine_similarity(left: Vector, right: Vector) -> float:
    return 0.0


# endregion similarity


# region search
def top_k(query: Vector, passages: Sequence[Passage], k: int) -> list[Hit]:
    return []


# endregion search
