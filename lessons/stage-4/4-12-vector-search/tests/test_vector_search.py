from functools import partial
from math import isclose
from types import ModuleType

from lesson_kit import assert_equal, assert_raises, call_within, explain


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
        ((1e300, 1e300), (1e-300, 1e-300), 1.0),
    ]:
        actual = call_within(partial(vectors.cosine_similarity, left, right), seconds=1)
        assert -1.0 <= actual <= 1.0, explain(
            f"浮点运算的误差可能让 {left} 和 {right} 的相似度略微越界",
            expected="在 [-1, 1] 内的相似度",
            actual=actual,
        )
        assert isclose(actual, expected, abs_tol=1e-12), explain(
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


def test_missing_direction(vectors: ModuleType) -> None:
    """遇到空向量或零向量时抛出 ValueError"""
    for left, right in [((), ()), ((0, 0), (1, 2)), ((1, 2), (0, 0))]:
        assert_raises(
            ValueError,
            partial(vectors.cosine_similarity, left, right),
            note=f"比较 {left} 和 {right} 时发现没有方向的向量",
            seconds=1,
        )


def test_nonfinite_coordinate(vectors: ModuleType) -> None:
    """任一坐标为 NaN 或无穷大时抛出 ValueError"""
    for left, right in [
        ((float("nan"), 1), (1, 2)),
        ((1, 2), (float("inf"), 2)),
        ((float("-inf"), 1), (1, 2)),
        ((1, float("nan")), (1, 2)),
        ((1, 2), (2, float("inf"))),
    ]:
        assert_raises(
            ValueError,
            partial(vectors.cosine_similarity, left, right),
            note=f"比较 {left} 和 {right} 前要检查两边的每个坐标",
            seconds=1,
        )


def test_top_k_by_score(vectors: ModuleType) -> None:
    """先按原始相似度从高到低排序，再取前 k 个并保留分数"""
    passages = [("early", (0, 2)), ("near", [3.0, 0.02]), ("winner", (1, 0)), ("opposite", (-1, 0))]
    for k, expected_ids in [(1, ["winner"]), (5, ["winner", "near", "early", "opposite"])]:
        hits = call_within(partial(vectors.top_k, [1, 0], passages, k), seconds=1)
        assert isinstance(hits, list), explain(
            "把排序并截取后的片段和分数放在列表中返回",
            expected="list",
            actual=type(hits).__name__,
        )
        for position, hit in enumerate(hits, start=1):
            assert isinstance(hit, tuple) and len(hit) == 2, explain(
                f"检查返回列表的第 {position} 项",
                expected="由片段 ID 和余弦相似度组成的二元组",
                actual=f"{type(hit).__name__} {hit!r}",
            )
        assert_equal(
            "要给全部候选排序，同分规则不能盖过未舍入时已有的分差",
            expected=expected_ids,
            actual=[passage_id for passage_id, _ in hits],
        )
        for passage_id, score in hits:
            expected = {"winner": 1.0, "near": 3.0 / (9.0004**0.5), "early": 0.0, "opposite": -1.0}[
                passage_id
            ]
            assert isclose(score, expected, abs_tol=1e-12), explain(
                f"{passage_id} 返回余弦相似度，保留计算精度",
                expected=expected,
                actual=score,
            )


def test_top_k_tie(vectors: ModuleType) -> None:
    """相似度相同时按片段 ID 升序排列"""
    passages = [("z", (1, 1)), ("a", (2, 2)), ("m", (3, 3))]
    result = call_within(lambda: vectors.top_k((1, 0), passages, 2), seconds=1)
    assert_equal(
        "同分时按片段 ID 排序，再从并列片段中取前两条",
        expected=["a", "m"],
        actual=[passage_id for passage_id, _ in result],
    )


def test_top_k_size(vectors: ModuleType) -> None:
    """k 为零或没有片段时返回空列表，k 为负数时抛出 ValueError"""
    for passages, k in [([], 4), ([("a", (1, 0))], 0)]:
        assert_equal(
            "没有候选或要求零条时返回空列表",
            expected=[],
            actual=call_within(partial(vectors.top_k, (1, 0), passages, k), seconds=1),
        )
    assert_raises(
        ValueError,
        lambda: vectors.top_k((1, 0), [("a", (1, 0))], -1),
        note="先判断 k 是否为负数，负数切片会有别的含义",
        seconds=1,
    )


def test_top_k_validation(vectors: ModuleType) -> None:
    """查询或任一片段向量无效时抛出 ValueError"""
    for query, passages, k in [
        ((0, 0), [], 2),
        ((1, 0), [("valid", (1, 0)), ("zero", (0, 0))], 1),
        ((1, 0), [("short", (1,))], 1),
        ((1, 0), [("broken", (1, float("nan")))], 0),
    ]:
        assert_raises(
            ValueError,
            partial(vectors.top_k, query, passages, k),
            note=f"返回结果前检查查询和全部片段，输入为 {query}、{passages}、k={k}",
            seconds=1,
        )
