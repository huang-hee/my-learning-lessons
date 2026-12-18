from statistics import mean

from policies import CHUNKS, QUERIES, RELEVANT
from retrieval import fuse, keyword_search, recall_at, rerank, vector_search

ROUTE_DEPTH = 3
RERANK_DEPTH = 3
BY_ID = {chunk.id: chunk for chunk in CHUNKS}


def show(ids: list[str]) -> str:
    return ", ".join(ids) if ids else "（空）"


def main() -> None:
    recalls: dict[str, list[tuple[float, float]]] = {
        name: [] for name in ("关键词", "向量", "融合", "重排")
    }

    print("第 1 幕　同一组问题走四条检索路径")
    for case, query in QUERIES.items():
        keywords = keyword_search(query, CHUNKS, ROUTE_DEPTH)
        vectors = vector_search(query, CHUNKS, ROUTE_DEPTH)
        fused = fuse([keywords, vectors])
        pool = fused[:RERANK_DEPTH]
        ordered = rerank(query, [BY_ID[chunk_id] for chunk_id in pool])
        relevant = RELEVANT[case]
        print(f"{case}｜{query.text}｜标注 {', '.join(sorted(relevant))}")
        print(f"  重排输入 {show(pool)}")
        for name, ranking in zip(recalls, (keywords, vectors, fused, ordered), strict=True):
            at_one, at_two = recall_at(ranking, relevant, 1), recall_at(ranking, relevant, 2)
            recalls[name].append((at_one, at_two))
            print(f"  {name} {show(ranking)}｜R@1={at_one:.2f} R@2={at_two:.2f}")

    print("第 2 幕　对每题的召回率取平均")
    for name, pairs in recalls.items():
        print(f"  {name}｜R@1={mean(a for a, _ in pairs):.2f} R@2={mean(b for _, b in pairs):.2f}")

    print("第 3 幕　缩小候选池，重排看不见证据")
    query = QUERIES["排序"]
    keywords = keyword_search(query, CHUNKS, ROUTE_DEPTH)
    vectors = vector_search(query, CHUNKS, ROUTE_DEPTH)
    fused = fuse([keywords, vectors])
    pool = fused[:1]
    ordered = rerank(query, [BY_ID[chunk_id] for chunk_id in pool])
    print(f"融合 {show(fused)}")
    print(f"重排输入 {show(pool)}｜重排输出 {show(ordered)}｜标注 taxi")


if __name__ == "__main__":
    main()
