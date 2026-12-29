"""两种合并办法：按名次相加（RRF），按归一化后的分数加权。"""

import use_lesson  # noqa: F401

from corpus import (
    CHUNKS,
    DOCUMENTS,
    KB_ID,
    PASSAGES,
    QUERIES,
    QUESTIONS,
    top_k,
)
from pipeline import ROUTE_DEPTH, scored_questions, summarize
from retrieval import bm25, fuse

type Hits = list[tuple[str, float]]


# region weighted
def normalize(hits: Hits) -> dict[str, float]:
    """最高分变成 1，最低分变成 0。"""
    if not hits:
        return {}
    low, high = min(score for _, score in hits), max(score for _, score in hits)
    span = high - low
    return {chunk_id: (score - low) / span if span else 1.0 for chunk_id, score in hits}


def weighted(keyword: Hits, vector: Hits, weight: float) -> list[str]:
    """weight 是关键词的比重，没进某张榜的片段在那一边得 0 分。"""
    left, right = normalize(keyword), normalize(vector)
    scores = {
        chunk_id: weight * left.get(chunk_id, 0.0) + (1 - weight) * right.get(chunk_id, 0.0)
        for chunk_id in left | right
    }
    return sorted(scores, key=lambda chunk_id: (-scores[chunk_id], chunk_id))


# endregion weighted


def routes(question_id: str) -> tuple[Hits, Hits]:
    keyword = bm25(QUESTIONS[question_id].text, DOCUMENTS, ROUTE_DEPTH)
    return keyword, top_k(QUERIES[question_id], PASSAGES, ROUTE_DEPTH, KB_ID)


def main() -> None:
    print(f"第 1 幕 · {QUESTIONS['q03'].text}")
    keyword, vector = routes("q03")
    for title, hits in (("关键词", keyword), ("向量", vector)):
        shown = [f"{CHUNKS[chunk_id].section} {score:.2f}" for chunk_id, score in hits[:3]]
        print(f"  {title}：{'，'.join(shown)}")
    for title, ranking in (
        ("按名次", fuse([[chunk_id for chunk_id, _ in hits] for hits in (keyword, vector)])),
        ("按分数，各占一半", weighted(keyword, vector, 0.5)),
    ):
        print(f"  {title}：{'，'.join(CHUNKS[chunk_id].section for chunk_id in ranking[:3])}")

    print("第 2 幕 · 24 道题的平均")
    found = {question_id: routes(question_id) for question_id in scored_questions()}
    rows = {
        "按名次，常数 60": {
            key: fuse([[chunk_id for chunk_id, _ in hits] for hits in pair])
            for key, pair in found.items()
        }
    }
    for weight in (0.2, 0.5, 0.8):
        rows[f"按分数，关键词占 {weight}"] = {
            key: weighted(*pair, weight) for key, pair in found.items()
        }
    for title, rankings in rows.items():
        row = summarize(rankings)
        print(f"  {title}：Recall@5 {row.recall_5:.3f}　MRR {row.mrr:.3f}")


if __name__ == "__main__":
    main()
