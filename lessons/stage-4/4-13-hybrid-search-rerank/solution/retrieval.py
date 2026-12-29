import logging
import re
from collections import Counter
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass
from math import isfinite, log

# 一次给一批（问题，正文），返回同样多的分数，越大越相关
type Scorer = Callable[[Sequence[tuple[str, str]]], Sequence[float]]

logger = logging.getLogger(__name__)


# region tokenize
WORDS = re.compile(r"[a-z0-9]+(?:-[a-z0-9]+)*|[\u3400-\u9fff]+")


def tokenize(text: str) -> list[str]:
    """英文和编号整个保留，汉字切成相邻的两个字；同一个词出现几次就返回几次。"""
    tokens: list[str] = []
    for run in WORDS.findall(text.casefold()):
        if run[0].isascii() or len(run) == 1:
            tokens.append(run)
        else:
            tokens.extend(run[i : i + 2] for i in range(len(run) - 1))
    return tokens


# endregion tokenize


# region bm25
def bm25(
    query: str, documents: Mapping[str, str], limit: int, k1: float = 1.2, b: float = 0.75
) -> list[tuple[str, float]]:
    """documents 是 {片段 ID: 正文}。返回 (片段 ID, 分数)，只包含命中了词的片段。"""
    counts = {chunk_id: Counter(tokenize(text)) for chunk_id, text in documents.items()}
    if not counts:
        return []
    average = sum(count.total() for count in counts.values()) / len(counts)
    scores: dict[str, float] = {}
    for term in dict.fromkeys(tokenize(query)):
        holders = [chunk_id for chunk_id, count in counts.items() if term in count]
        idf = log(1 + (len(counts) - len(holders) + 0.5) / (len(holders) + 0.5))
        for chunk_id in holders:
            times = counts[chunk_id][term]
            length = counts[chunk_id].total() / average
            gain = times * (k1 + 1) / (times + k1 * (1 - b + b * length))
            scores[chunk_id] = scores.get(chunk_id, 0.0) + idf * gain
    return sorted(scores.items(), key=lambda item: (-item[1], item[0]))[:limit]


# endregion bm25


# region fuse
def fuse(rankings: Sequence[Sequence[str]], constant: int = 60) -> list[str]:
    """每张榜是一串片段 ID，第 1 名在最前。返回合并后的整张榜，不重复。"""
    scores: dict[str, float] = {}
    for ranking in rankings:
        for rank, chunk_id in enumerate(dict.fromkeys(ranking), start=1):
            scores[chunk_id] = scores.get(chunk_id, 0.0) + 1 / (constant + rank)
    return sorted(scores, key=lambda chunk_id: (-scores[chunk_id], chunk_id))


# endregion fuse


# region types
@dataclass(frozen=True)
class Reranked:
    ids: list[str]
    degraded: bool  # True 表示重排没做成，ids 就是融合的顺序


# endregion types


# region rerank
def rerank(
    query: str,
    ranking: Sequence[str],
    documents: Mapping[str, str],
    score: Scorer,
    depth: int = 20,
    batch_size: int = 8,
) -> Reranked:
    """只重排前 depth 条，后面的保持原来的顺序。"""
    pool = list(ranking[:depth])
    try:
        scores: list[float] = []
        for start in range(0, len(pool), batch_size):
            batch = pool[start : start + batch_size]
            values = list(score([(query, documents[chunk_id]) for chunk_id in batch]))
            if len(values) != len(batch) or not all(map(isfinite, values)):
                raise ValueError("重排模型返回的分数不能用")
            scores.extend(values)
    except Exception:
        logger.warning("重排失败，沿用融合的顺序", exc_info=True)
        return Reranked(list(ranking), degraded=True)
    order = sorted(range(len(pool)), key=lambda index: -scores[index])
    return Reranked([pool[index] for index in order] + list(ranking[depth:]), degraded=False)


# endregion rerank
