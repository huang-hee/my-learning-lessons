"""同一道题依次经过关键词、向量、融合、重排，看每一步把谁放在前面。"""

import logging
from collections.abc import Sequence

from corpus import CHUNKS, DOCUMENTS, QUESTIONS, OfflineReranker
from pipeline import STAGES, load_retrieval, scored_questions, search, summarize


def names(ranking: Sequence[str], relevant: frozenset[str], limit: int = 3) -> str:
    marked = [
        ("*" if chunk_id in relevant else "") + CHUNKS[chunk_id].section
        for chunk_id in ranking[:limit]
    ]
    return "，".join(marked) or "（没有结果）"


def offline(pairs: Sequence[tuple[str, str]]) -> Sequence[float]:
    raise ConnectionError("重排服务连不上")


def main() -> None:
    code, model = load_retrieval(), OfflineReranker()

    print("第 1 幕 · 每一步的前 3 名，带 * 的是能回答问题的片段")
    for question_id in ("q02", "q13"):
        question = QUESTIONS[question_id]
        print(f" {question.text}")
        for stage, ranking in search(code, question_id, model).items():
            print(f"  {stage}：{names(ranking, question.relevant)}")

    print("\n第 2 幕 · 24 道题的平均")
    results = {question_id: search(code, question_id, model) for question_id in scored_questions()}
    for stage in STAGES:
        row = summarize({key: rankings[stage] for key, rankings in results.items()})
        print(f"  {stage}　第 1 名就对 {row.recall_1:.3f}　前 5 条找回 {row.recall_5:.3f}")

    print("\n第 3 幕 · 重排服务连不上")
    question = QUESTIONS["q13"]
    logging.disable()  # 演示里不打印堆栈
    result = code.rerank(question.text, results["q13"]["融合"], DOCUMENTS, offline)
    print(f"  {question.text}")
    print(f"  降级：{result.degraded}　{names(result.ids, question.relevant)}")


if __name__ == "__main__":
    main()
