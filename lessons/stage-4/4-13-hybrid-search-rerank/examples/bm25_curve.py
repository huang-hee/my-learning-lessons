"""BM25 的三个因子分别怎样影响得分。"""

from math import log

import use_lesson  # noqa: F401

from corpus import CHUNKS, DOCUMENTS
from retrieval import bm25, tokenize


# region factors
def idf(total: int, holders: int) -> float:
    return log(1 + (total - holders + 0.5) / (holders + 0.5))


def gain(times: int, length: float = 1.0, k1: float = 1.2, b: float = 0.75) -> float:
    """length 是文档长度除以平均长度。"""
    return times * (k1 + 1) / (times + k1 * (1 - b + b * length))


# endregion factors


def main() -> None:
    print("第 1 幕 · 词有多少见，46 条里")
    words = {chunk_id: set(tokenize(text)) for chunk_id, text in DOCUMENTS.items()}
    for word in ("报销", "住宿", "商务", "receipt-03"):
        holders = sum(word in found for found in words.values())
        print(f"  {word}：{holders} 条里有，idf = {idf(len(words), holders):.2f}")

    print("第 2 幕 · 同一个词出现几次，长度正好是平均值")
    print("  " + "　".join(f"{times} 次 {gain(times):.2f}" for times in (1, 2, 3, 5, 10, 100)))

    print("第 3 幕 · 出现 1 次，文档长短不同")
    print("  " + "　".join(f"{length} 倍 {gain(1, length):.2f}" for length in (0.5, 1, 2, 4)))

    print("第 4 幕 · 查「住宿发票」，前 3 名")
    for chunk_id, score in bm25("住宿发票", DOCUMENTS, 3):
        chunk = CHUNKS[chunk_id]
        found = [word for word in ("住宿", "宿发", "发票") if word in words[chunk_id]]
        print(f"  {score:.2f}　{chunk.section}　命中 {'、'.join(found)}")


if __name__ == "__main__":
    main()
