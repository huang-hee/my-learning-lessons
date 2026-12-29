"""把四步连起来跑公用题集，并算两个指标。演示和示例共用。"""

import importlib
import sys
from collections.abc import Collection, Sequence
from dataclasses import dataclass
from pathlib import Path
from statistics import mean
from types import ModuleType

from corpus import DOCUMENTS, QUESTIONS, OfflineReranker, vector_route

ROUTE_DEPTH = 20
STAGES = ("关键词", "向量", "融合", "重排")


def load_retrieval() -> ModuleType:
    """从当前目录导入 retrieval.py：判题工具会切到练习目录或参考答案目录。"""
    sys.path.insert(0, str(Path.cwd()))
    try:
        return importlib.import_module("retrieval")
    finally:
        sys.path.pop(0)


# region search
def search(
    code: ModuleType, question_id: str, score: OfflineReranker, depth: int = 20
) -> dict[str, list[str]]:
    """一道题在每一步得到的整张榜。"""
    text = QUESTIONS[question_id].text
    keyword = [chunk_id for chunk_id, _ in code.bm25(text, DOCUMENTS, ROUTE_DEPTH)]
    vector = vector_route(question_id, ROUTE_DEPTH)
    fused = code.fuse([keyword, vector])
    reranked = code.rerank(text, fused, DOCUMENTS, score.predict, depth).ids
    return dict(zip(STAGES, (keyword, vector, fused, reranked), strict=True))


# endregion search


# region metrics
def recall_at(ranking: Sequence[str], relevant: Collection[str], k: int) -> float:
    """前 k 条里找回了几成该找的片段。"""
    return len(set(ranking[:k]) & set(relevant)) / len(relevant)


def reciprocal_rank(ranking: Sequence[str], relevant: Collection[str]) -> float:
    """第一条正确片段排第几，就得几分之一；一条都没有得 0。"""
    ranks = (rank for rank, chunk_id in enumerate(ranking, start=1) if chunk_id in relevant)
    return 1 / next(ranks, float("inf"))


# endregion metrics


@dataclass(frozen=True)
class Summary:
    recall_1: float
    recall_5: float
    recall_10: float
    mrr: float


def summarize(rankings: dict[str, Sequence[str]]) -> Summary:
    """rankings 是 {题号: 排名}，每道题一样重，取平均。"""
    pairs = [(ranking, QUESTIONS[key].relevant) for key, ranking in rankings.items()]
    return Summary(
        mean(recall_at(ranking, relevant, 1) for ranking, relevant in pairs),
        mean(recall_at(ranking, relevant, 5) for ranking, relevant in pairs),
        mean(recall_at(ranking, relevant, 10) for ranking, relevant in pairs),
        mean(reciprocal_rank(ranking, relevant) for ranking, relevant in pairs),
    )


def scored_questions() -> list[str]:
    """算平均的 24 道题：有答案，而且不依赖上一句话。"""
    return [q.id for q in QUESTIONS.values() if q.relevant and q.kind != "追问"]
