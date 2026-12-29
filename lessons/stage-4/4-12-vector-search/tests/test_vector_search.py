from collections.abc import Sequence
from functools import partial
from math import isclose
from types import ModuleType
from typing import Any

from lesson_kit import assert_equal, assert_raises, call_within, explain

type Rows = Sequence[tuple[str, str, Sequence[float]]]


def make(vectors: ModuleType, rows: Rows) -> list[Any]:
    return [vectors.Passage(chunk_id, kb_id, vector) for chunk_id, kb_id, vector in rows]


def search(
    vectors: ModuleType, query: Sequence[float], rows: Rows, k: int, kb_id: str = "travel"
) -> Any:
    passages = make(vectors, rows)
    return call_within(lambda: vectors.top_k(query, passages, k, kb_id), seconds=2)


def test_cosine_direction(vectors: ModuleType) -> None:
    """按坐标位置计算余弦相似度，区分同向、垂直和反向"""
    for left, right, expected in [
        ((1, 2, -1), (3, 6, -3), 1.0),
        ((2, 1, 4), (1, 2, -1), 0.0),
        ((3, 1), (-6, -2), -1.0),
        ([1, 0], (3, 4), 0.6),
        ((1, 0), [4, 3], 0.8),
        ((1, 1, 1), (1, 1, 1), 1.0),
        ((1, 1, 1), (-1, -1, -1), -1.0),
    ]:
        actual = call_within(partial(vectors.cosine_similarity, left, right), seconds=1)
        assert isclose(actual, expected, abs_tol=1e-9), explain(
            f"相乘时要配对相同位置，再除以两边的长度。输入为 {left} 和 {right}",
            expected=expected,
            actual=actual,
        )


def test_different_dimensions(vectors: ModuleType) -> None:
    """两边向量的维度不同时抛出 ValueError"""
    for left, right in [((1, 2), (3,)), ((3,), (1, 2))]:
        assert_raises(
            ValueError,
            partial(vectors.cosine_similarity, left, right),
            note=f"比较 {left} 和 {right} 前要检查维度，不能截掉多出来的坐标",
            seconds=1,
        )


def test_invalid_vector(vectors: ModuleType) -> None:
    """空向量、零向量，或者坐标里有 NaN、无穷大时抛出 ValueError"""
    nan, inf = float("nan"), float("inf")
    for left, right in [
        ((), ()),
        ((0, 0), (1, 2)),
        ((1, 2), (0, 0)),
        ((nan, 1), (1, 2)),
        ((1, 2), (2, nan)),
        ((1, 2), (inf, 2)),
        ((-inf, 1), (1, 2)),
    ]:
        assert_raises(
            ValueError,
            partial(vectors.cosine_similarity, left, right),
            note=f"比较 {left} 和 {right} 时，有一边算不出方向",
            seconds=1,
        )


def test_top_k_by_score(vectors: ModuleType) -> None:
    """先按原始相似度从高到低排序，再取前 k 条并保留分数"""
    rows = [
        ("early", "travel", (0, 2)),
        ("near", "travel", (3.0, 0.02)),
        ("winner", "travel", (1, 0)),
        ("opposite", "travel", (-1, 0)),
    ]
    scores = {"winner": 1.0, "near": 3.0 / (9.0004**0.5), "early": 0.0, "opposite": -1.0}
    for k, expected_ids in [(1, ["winner"]), (9, ["winner", "near", "early", "opposite"])]:
        hits = search(vectors, (1, 0), rows, k)
        for position, hit in enumerate(hits, start=1):
            assert isinstance(hit, tuple) and len(hit) == 2, explain(
                f"检查返回的第 {position} 项",
                expected="由片段 ID 和余弦相似度组成的二元组",
                actual=f"{type(hit).__name__} {hit!r}",
            )
        assert_equal(
            f"k={k} 时给全部候选打分、排序，再截取。两个分数只差万分之几也要分出先后",
            expected=expected_ids,
            actual=[chunk_id for chunk_id, _ in hits],
        )
        for chunk_id, score in hits:
            assert isclose(score, scores[chunk_id], abs_tol=1e-9), explain(
                f"{chunk_id} 返回余弦相似度，不要提前舍入",
                expected=scores[chunk_id],
                actual=score,
            )


def test_top_k_tie(vectors: ModuleType) -> None:
    """相似度相同时按片段 ID 升序排列"""
    # 三条都和查询同向，坐标取 2 的整数次幂，换一种算法也不会有舍入误差
    rows = [("z", "travel", (1, 0)), ("a", "travel", (2, 0)), ("m", "travel", (4, 0))]
    assert_equal(
        "同分时按片段 ID 排序，再从并列片段中取前两条",
        expected=["a", "m"],
        actual=[chunk_id for chunk_id, _ in search(vectors, (1, 0), rows, 2)],
    )


def test_top_k_filter(vectors: ModuleType) -> None:
    """先按知识库筛选再取前 k 条，别的库的片段不占名额"""
    rows = [
        ("f1", "finance", (1, 0)),
        ("f2", "finance", (1, 0.01)),
        ("t1", "travel", (1, 1)),
        ("t2", "travel", (1, 2)),
        ("t3", "travel", (1, 3)),
    ]
    for kb_id, expected in [("travel", ["t1", "t2"]), ("finance", ["f1", "f2"]), ("hr", [])]:
        assert_equal(
            f"在 {kb_id} 库里取前 2 条。最像的两条都在 finance 库，"
            "先取前 2 条再筛，travel 库就一条都不剩",
            expected=expected,
            actual=[chunk_id for chunk_id, _ in search(vectors, (1, 0), rows, 2, kb_id)],
        )


def test_top_k_size(vectors: ModuleType) -> None:
    """k 为零或没有片段时返回空列表，k 为负数时抛出 ValueError"""
    one: Rows = [("a", "travel", (1, 0))]
    empty: Rows = []
    for rows, k in [(empty, 4), (one, 0)]:
        assert_equal(
            "没有候选或要求零条时返回空列表",
            expected=[],
            actual=search(vectors, (1, 0), rows, k),
        )
    passages = make(vectors, one)
    assert_raises(
        ValueError,
        lambda: vectors.top_k((1, 0), passages, -1, "travel"),
        note="先判断 k 是否为负数，负数切片会有别的含义",
        seconds=1,
    )


def test_top_k_validation(vectors: ModuleType) -> None:
    """查询向量或这个库里任一片段的向量无效时抛出 ValueError"""
    cases: list[tuple[Sequence[float], Rows, int]] = [
        ((0, 0), [], 2),
        ((1, 0), [("valid", "travel", (1, 0)), ("zero", "travel", (0, 0))], 1),
        ((1, 0), [("short", "travel", (1,))], 1),
        ((1, 0), [("broken", "travel", (1, float("nan")))], 1),
    ]
    for query, rows, k in cases:
        passages = make(vectors, rows)
        assert_raises(
            ValueError,
            partial(vectors.top_k, query, passages, k, "travel"),
            note=f"返回结果前检查查询和片段，输入为 {query}、{rows}、k={k}",
            seconds=1,
        )
