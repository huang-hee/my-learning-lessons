import importlib
import sys
from collections.abc import Sequence
from pathlib import Path

# region sample
QUERY = (1.0, 0.0)
PASSAGES = [
    ("a-flight", (3.0, 4.0)),
    ("b-hotel", (4.0, 3.0)),
    ("c-train", (2.0, 0.0)),
    ("d-rail", (1.0, 0.0)),
    ("e-meal", (0.0, 1.0)),
]
TITLES = {
    "a-flight": "机票报销",
    "b-hotel": "住宿标准",
    "c-train": "高铁席别",
    "d-rail": "火车票席别",
    "e-meal": "餐费标准",
}
# endregion sample


def show(hits: Sequence[tuple[str, float]]) -> None:
    for passage_id, score in hits:
        print(f"{passage_id} {TITLES[passage_id]} {score:.3f}")
    if not hits:
        print("没有返回片段")


def main() -> None:
    sys.path.insert(0, str(Path.cwd()))
    search = importlib.import_module("vector_search")

    print("第 1 幕 · 调换坐标位置，方向和分数都变了")
    for passage_id, vector in PASSAGES[:2]:
        score = search.cosine_similarity(QUERY, vector)
        print(f"{TITLES[passage_id]} {vector} → {score:.3f}")

    print("\n第 2 幕 · 按相似度取前 3 条，同分时看 ID")
    show(search.top_k(QUERY, PASSAGES, 3))

    print("\n第 3 幕 · 输入的向量失效时，说明原因")
    for query in [(0.0, 0.0), (1.0,)]:
        try:
            search.top_k(query, PASSAGES, 3)
        except ValueError as error:
            print(f"{query} → {error}")
        else:
            print(f"{query} → 没有报告错误")


if __name__ == "__main__":
    main()
