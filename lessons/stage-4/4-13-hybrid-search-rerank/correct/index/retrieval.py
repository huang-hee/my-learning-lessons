"""另一种写法：倒排索引、字典累加、按元组排序。"""

import logging
import re
from collections import Counter, defaultdict
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass
from itertools import batched
from math import fsum, isfinite, log

type Scorer = Callable[[Sequence[tuple[str, str]]], Sequence[float]]


@dataclass(frozen=True)
class Reranked:
    ids: list[str]
    degraded: bool


def tokenize(text: str) -> list[str]:
    lowered = text.lower()
    tokens = re.findall(r"[a-z0-9]+(?:-[a-z0-9]+)*", lowered)
    for run in re.findall(r"[一-鿿]+", lowered):
        tokens += [left + right for left, right in zip(run, run[1:], strict=False)] or [run]
    return tokens


def bm25(
    query: str, documents: Mapping[str, str], limit: int, k1: float = 1.2, b: float = 0.75
) -> list[tuple[str, float]]:
    postings: dict[str, dict[str, int]] = defaultdict(dict)
    lengths: dict[str, int] = {}
    for chunk_id, text in documents.items():
        counter = Counter(tokenize(text))
        lengths[chunk_id] = sum(counter.values())
        for term, times in counter.items():
            postings[term][chunk_id] = times
    parts: dict[str, list[float]] = defaultdict(list)
    for term in set(tokenize(query)):
        found = postings.get(term, {})
        idf = log(1 + (len(documents) - len(found) + 0.5) / (len(found) + 0.5))
        for chunk_id, times in found.items():
            relative = lengths[chunk_id] * len(lengths) / sum(lengths.values())
            parts[chunk_id].append(idf * times * (k1 + 1) / (times + k1 * (1 - b + b * relative)))
    # 相加的先后不同，浮点数的末位会不同，用 fsum 保证同分的仍然同分
    scores = [(chunk_id, fsum(values)) for chunk_id, values in parts.items()]
    scores.sort()
    scores.sort(key=lambda item: item[1], reverse=True)
    return scores[:limit]


def fuse(rankings: Sequence[Sequence[str]], constant: int = 60) -> list[str]:
    total: Counter[str] = Counter()
    for ranking in rankings:
        total.update({chunk_id: 1 / (constant + i + 1) for i, chunk_id in enumerate(ranking)})  # type: ignore[arg-type]
    return [chunk_id for _, chunk_id in sorted((-value, key) for key, value in total.items())]


def rerank(
    query: str,
    ranking: Sequence[str],
    documents: Mapping[str, str],
    score: Scorer,
    depth: int = 20,
    batch_size: int = 8,
) -> Reranked:
    scores: dict[str, float] = {}
    for batch in batched(ranking[:depth], batch_size):
        try:
            values = score([(query, documents[chunk_id]) for chunk_id in batch])
            scores.update(zip(batch, values, strict=True))
        except Exception as error:
            logging.warning("重排失败：%s", error)
            return Reranked(list(ranking), True)
    if not all(isfinite(value) for value in scores.values()):
        return Reranked(list(ranking), True)
    before = {chunk_id: place for place, chunk_id in enumerate(ranking)}
    head = sorted(scores, key=lambda chunk_id: (-scores[chunk_id], before[chunk_id]))
    return Reranked([*head, *ranking[depth:]], False)
