"""四步各贡献了什么：平均分、逐题的名次、耗时。"""

from collections.abc import Callable
from statistics import median
from time import perf_counter

import use_lesson  # noqa: F401

import retrieval
from corpus import DOCUMENTS, QUESTIONS, OfflineReranker, vector_route
from pipeline import ROUTE_DEPTH, STAGES, recall_at, scored_questions, search, summarize


def places(ranking: list[str], relevant: frozenset[str]) -> str:
    ranks = sorted(ranking.index(item) + 1 for item in relevant if item in ranking)
    missing = ["没有"] * (len(relevant) - len(ranks))
    return "、".join([*map(str, ranks), *missing])


def milliseconds(run: Callable[[str], object], question_ids: list[str]) -> float:
    times = []
    for question_id in question_ids:
        started = perf_counter()
        run(question_id)
        times.append((perf_counter() - started) * 1000)
    return median(times)


def main() -> None:
    model = OfflineReranker()
    ids = scored_questions()
    results = {key: search(retrieval, key, model) for key in ids}

    print("第 1 幕 · 24 道题的平均")
    print("  　　　　Recall@1　Recall@5　Recall@10　MRR")
    for stage in STAGES:
        row = summarize({key: rankings[stage] for key, rankings in results.items()})
        cells = (row.recall_1, row.recall_5, row.recall_10, row.mrr)
        print(f"  {stage:　<3}　{'　　'.join(f'{value:.3f}' for value in cells)}")

    print("第 2 幕 · 正确片段的名次，只列四步不全是第 1 名的题")
    for key, rankings in results.items():
        relevant = QUESTIONS[key].relevant
        cells = [places(rankings[stage], relevant) for stage in STAGES]
        if any(cell != "1" for cell in cells):
            print(f"  {key} {QUESTIONS[key].text}　{' → '.join(cells)}")

    # region pinned
    print("第 3 幕 · 问题里有编号时，不重排")
    pinned = {}
    for key, rankings in results.items():
        words = retrieval.tokenize(QUESTIONS[key].text)
        has_code = any("-" in word for word in words)
        pinned[key] = rankings["融合" if has_code else "重排"]
    # endregion pinned
    row = summarize(pinned)
    print(f"  Recall@1 {row.recall_1:.3f}　Recall@5 {row.recall_5:.3f}　MRR {row.mrr:.3f}")
    full = [key for key in ids if recall_at(pinned[key], QUESTIONS[key].relevant, 5) < 1]
    print(f"  前 5 条仍然没找全的题：{'、'.join(full)}")

    print("第 4 幕 · 一道题的耗时，中位数，46 条片段")
    keyword = milliseconds(
        lambda key: retrieval.bm25(QUESTIONS[key].text, DOCUMENTS, ROUTE_DEPTH), ids
    )
    vector = milliseconds(lambda key: vector_route(key, ROUTE_DEPTH), ids)
    pairs = {key: [results[key]["关键词"], results[key]["向量"]] for key in ids}
    fused = milliseconds(lambda key: retrieval.fuse(pairs[key]), ids)
    print(f"  关键词 {keyword:.2f} ms　向量 {vector:.2f} ms　融合 {fused:.3f} ms")


if __name__ == "__main__":
    main()
