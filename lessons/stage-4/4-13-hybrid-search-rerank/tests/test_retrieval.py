import logging
from collections import Counter
from collections.abc import Callable, Mapping, Sequence
from functools import partial
from math import isclose, log
from types import ModuleType
from typing import Any

import pytest
from lesson_kit import assert_equal, call_within, explain

type Pairs = Sequence[tuple[str, str]]


def tokens(retrieval: ModuleType, text: str) -> list[str]:
    return list(call_within(partial(retrieval.tokenize, text), seconds=1))


def keyword(
    retrieval: ModuleType, query: str, documents: Mapping[str, str], limit: int = 10, **options: Any
) -> list[tuple[str, float]]:
    run = partial(retrieval.bm25, query, documents, limit, **options)
    return [(chunk_id, score) for chunk_id, score in call_within(run, seconds=2)]


def check_scores(actual: list[tuple[str, float]], expected: dict[str, float], note: str) -> None:
    got = dict(actual)
    same = got.keys() == expected.keys() and all(
        isclose(got[key], expected[key], abs_tol=1e-6) for key in expected
    )
    assert same, explain(note, expected=expected, actual=got)


def test_tokenize_words(retrieval: ModuleType) -> None:
    """英文、数字和带连字符的编号整个保留，不分大小写"""
    for text, expected in [
        ("AUDIT-12", ["audit-12"]),
        ("Audit-12, vpn", ["audit-12", "vpn"]),
        ("USB3 / A-1-b", ["usb3", "a-1-b"]),
    ]:
        assert_equal(f"切分 {text!r}", expected=expected, actual=tokens(retrieval, text))


def test_tokenize_chinese(retrieval: ModuleType) -> None:
    """连着的汉字切成相邻的两个字，单独一个字自己成词"""
    for text, expected in [
        ("会议室", ["会议", "议室"]),
        ("会议室，预约", ["会议", "议室", "预约"]),
        ("灯", ["灯"]),
        ("", []),
    ]:
        assert_equal(
            f"切分 {text!r}，标点两边的字不能拼成一个词",
            expected=expected,
            actual=tokens(retrieval, text),
        )


def test_tokenize_mixed(retrieval: ModuleType) -> None:
    """中英文混在一起时逐段切分，重复出现的词都保留"""
    for text, expected in [
        ("ROOM-7会议室不能充电", ["room-7", "会议", "议室", "室不", "不能", "能充", "充电"]),
        ("预约 VPN 预约", ["预约", "vpn", "预约"]),
        ("每日50元", ["每日", "50", "元"]),
    ]:
        # 先切英文还是先切汉字，不影响打分，所以只比较每个词出现几次
        assert_equal(
            f"{text!r} 里每个词出现的次数",
            expected=dict(Counter(expected)),
            actual=dict(Counter(tokens(retrieval, text))),
        )


def test_bm25_rare_word(retrieval: ModuleType) -> None:
    """少见的词得分高，按 ln(1 + (N - n + 0.5) / (n + 0.5)) 计算"""
    # 每条都是两个词、长度相同，词频都是 1，得分就等于 idf
    documents = {"a": "alpha beta", "b": "alpha gamma", "c": "alpha delta", "d": "omega sigma"}
    common, rare = log(1 + 1.5 / 3.5), log(1 + 3.5 / 1.5)
    check_scores(
        keyword(retrieval, "alpha", documents),
        {"a": common, "b": common, "c": common},
        "alpha 出现在 4 条里的 3 条",
    )
    check_scores(
        keyword(retrieval, "alpha beta", documents),
        {"a": common + rare, "b": common, "c": common},
        "命中两个词时，分数相加；beta 只出现在 1 条里，应当更值钱",
    )


def test_bm25_frequency_and_length(retrieval: ModuleType) -> None:
    """词出现得越多得分越高但越来越慢，文档比平均长就打折，按 k1 和 b 计算"""
    # other 没有命中，也要算进平均长度：三条平均 5 个词，只算命中的两条是 4 个
    documents = {
        "once": "alpha one",
        "many": "alpha alpha alpha one two three",
        "other": "x y z w u v t",
    }
    idf = log(1 + 1.5 / 2.5)

    def gain(times: int, length: float, k1: float, b: float) -> float:
        return idf * times * (k1 + 1) / (times + k1 * (1 - b + b * length))

    for k1, b in [(1.2, 0.75), (2.0, 0.0), (0.5, 1.0)]:
        check_scores(
            keyword(retrieval, "alpha", documents, k1=k1, b=b),
            {"once": gain(1, 2 / 5, k1, b), "many": gain(3, 6 / 5, k1, b)},
            f"没命中的 other 也算进平均长度，平均是 5 个词，k1 = {k1}，b = {b}",
        )
    check_scores(
        keyword(retrieval, "alpha", documents),
        {"once": gain(1, 2 / 5, 1.2, 0.75), "many": gain(3, 6 / 5, 1.2, 0.75)},
        "没有传 k1 和 b 时，用 1.2 和 0.75",
    )


def test_bm25_only_hits(retrieval: ModuleType) -> None:
    """一个词都没命中的片段不进榜，全都没命中就返回空列表"""
    documents = {"a": "会议室预约", "b": "工位申请", "c": "停车登记"}
    found = keyword(retrieval, "怎样预约会议室", documents)
    assert_equal("只有 a 有相同的词", expected=["a"], actual=[chunk_id for chunk_id, _ in found])
    assert_equal("没有一条命中", expected=[], actual=keyword(retrieval, "食堂几点开门", documents))
    assert_equal("一条文档都没有", expected=[], actual=keyword(retrieval, "预约", {}))


def test_bm25_order(retrieval: ModuleType) -> None:
    """按分数从高到低排，同分按片段 ID 升序，再取前 limit 条"""
    documents = {"d": "预约 会议", "c": "预约 工位", "a": "预约 车位", "b": "停车 登记"}
    found = keyword(retrieval, "预约会议", documents)
    assert_equal(
        "d 命中两个词，a 和 c 同分",
        expected=["d", "a", "c"],
        actual=[chunk_id for chunk_id, _ in found],
    )
    found = keyword(retrieval, "预约会议", documents, 2)
    assert_equal(
        "limit = 2，先排序再截取", expected=["d", "a"], actual=[chunk_id for chunk_id, _ in found]
    )


def test_fuse_ranks(retrieval: ModuleType) -> None:
    """名次从 1 开始，每张榜给出 1 / (常数 + 名次) 分，同分按片段 ID 升序"""
    for rankings, constant, expected in [
        # 名次从 0 开始时，a 和 b 会同分
        ([["a", "b"], ["c", "b"]], 1, ["b", "a", "c"]),
        # 不看传进来的常数时，c 会排到第一
        ([["a", "b", "c"], ["d", "e", "c"]], 1, ["a", "c", "d", "b", "e"]),
        ([["a", "b", "c"], ["d", "e", "c"]], 60, ["c", "a", "d", "b", "e"]),
    ]:
        actual = call_within(partial(retrieval.fuse, rankings, constant), seconds=1)
        assert_equal(f"合并 {rankings}，常数是 {constant}", expected=expected, actual=list(actual))
    # 第 6、9 名胜过第 2、14 名，常数小于 60 就反过来
    # 第 1、13 名胜过第 5、8 名，常数大于 60 就反过来
    for winner, loser in [((6, 9), (2, 14)), ((1, 13), (5, 8))]:
        rankings = [
            [{win: "win", lose: "lose"}.get(rank, f"{side}{rank}") for rank in range(1, 15)]
            for side, win, lose in zip("xy", winner, loser, strict=True)
        ]
        order = list(call_within(partial(retrieval.fuse, rankings), seconds=1))
        assert_equal(
            f"没有传常数时用 60：在两张榜排第 {winner[0]}、{winner[1]} 名的 win，"
            f"总分比第 {loser[0]}、{loser[1]} 名的 lose 高一点",
            expected=["win", "lose"],
            actual=[chunk_id for chunk_id in order if chunk_id in ("win", "lose")],
        )


def test_fuse_sum(retrieval: ModuleType) -> None:
    """同一片段在几张榜里的分数相加，合并后只出现一次"""
    for rankings, expected in [
        ([["a", "b"], ["c", "b"]], ["b", "a", "c"]),
        ([["b", "a"], ["b", "c"], ["c", "d"]], ["b", "c", "a", "d"]),
        ([[], ["b", "a"]], ["b", "a"]),
    ]:
        actual = call_within(partial(retrieval.fuse, rankings), seconds=1)
        assert_equal(f"合并 {rankings}", expected=expected, actual=list(actual))


class Model:
    """假的重排模型：按正文查分数，记下每次收到了什么。"""

    def __init__(
        self, scores: dict[str, float], spoil: Callable[[int, list[float]], list[float]] | None
    ) -> None:
        self.scores = scores
        self.spoil = spoil
        self.calls: list[list[tuple[str, str]]] = []

    def __call__(self, pairs: Pairs) -> list[float]:
        self.calls.append(list(pairs))
        values = [self.scores[text] for _, text in pairs]
        return self.spoil(len(self.calls), values) if self.spoil else values


SCORES = {"a": 0.1, "b": 0.7, "c": 0.3, "d": 0.9, "e": 0.7, "f": 1.0, "g": 0.2}
LONG = "abcdefghijklmnopqrstuvw"
SCORES |= {name: 2.0 for name in LONG[7:]}
TEXTS = {name: f"正文 {name}" for name in LONG}


def run_rerank(
    retrieval: ModuleType,
    ranking: str,
    spoil: Callable[[int, list[float]], list[float]] | None = None,
    **options: int,
) -> tuple[Any, Model]:
    model = Model({TEXTS[name]: score for name, score in SCORES.items()}, spoil)
    run = partial(retrieval.rerank, "怎样预约", list(ranking), TEXTS, model, **options)
    return call_within(run, seconds=2), model


def sent(model: Model) -> list[str]:
    return [text.removeprefix("正文 ") for call in model.calls for _, text in call]


def test_rerank_depth(retrieval: ModuleType) -> None:
    """只重排前 depth 条，后面的保持原来的顺序接在后面"""
    result, model = run_rerank(retrieval, "abcdefg", depth=4)
    assert_equal("depth = 4，交给模型打分的片段", expected=list("abcd"), actual=sorted(sent(model)))
    assert_equal(
        "前 4 条按新分数排，e、f、g 不动", expected=list("dbcaefg"), actual=list(result.ids)
    )
    assert_equal("重排做成了", expected=False, actual=result.degraded)
    result, _ = run_rerank(retrieval, "ab", depth=20)
    assert_equal("不足 depth 条时全部重排", expected=list("ba"), actual=list(result.ids))
    _, model = run_rerank(retrieval, LONG)
    assert_equal(
        "榜上有 23 条，没有传 depth 时重排前 20 条",
        expected=list(LONG[:20]),
        actual=sorted(sent(model)),
    )


def test_rerank_batches(retrieval: ModuleType) -> None:
    """每次最多给模型 batch_size 条，分数和片段对得上，同分保持原来的顺序"""
    result, model = run_rerank(retrieval, "ebgacdf", depth=7, batch_size=3)
    sizes = [len(call) for call in model.calls]
    assert max(sizes, default=0) <= 3 and len(sizes) == 3, explain(
        "7 条，每批最多 3 条", expected=[3, 3, 1], actual=sizes
    )
    questions = {question for call in model.calls for question, _ in call}
    assert_equal("每一对的第一项是问题，第二项是正文", expected={"怎样预约"}, actual=questions)
    assert_equal(
        "e 和 b 都是 0.7 分，e 原来在前", expected=list("fdebcga"), actual=list(result.ids)
    )
    for count, expected in [(8, [8]), (9, [8, 1])]:
        _, model = run_rerank(retrieval, LONG[:count])
        sizes = sorted((len(call) for call in model.calls), reverse=True)
        assert max(sizes, default=0) <= 8 and len(sizes) == len(expected), explain(
            f"{count} 条，没有传 batch_size 时每批最多 8 条", expected=expected, actual=sizes
        )


def test_rerank_fallback(retrieval: ModuleType, caplog: pytest.LogCaptureFixture) -> None:
    """任何一批出错、少给分数或给出 NaN 时，整张榜退回原来的顺序并标明降级"""
    caplog.set_level(logging.CRITICAL)
    result, _ = run_rerank(retrieval, "abcd", batch_size=2)
    assert_equal(
        "模型正常时", expected=(list("dbca"), False), actual=(list(result.ids), result.degraded)
    )

    def timeout(call: int, values: list[float]) -> list[float]:
        if call == 2:
            raise TimeoutError("重排超时")
        return values

    def crash(call: int, values: list[float]) -> list[float]:
        raise RuntimeError("显存不够")

    def short(call: int, values: list[float]) -> list[float]:
        return values[:-1] if call == 2 else values

    def broken(call: int, values: list[float]) -> list[float]:
        return [float("nan"), *values[1:]] if call == 2 else values

    for title, spoil in [
        ("第 2 批超时", timeout),
        ("第 1 批就出错", crash),
        ("第 2 批少给一个分数", short),
        ("第 2 批有一个 NaN", broken),
    ]:
        result, _ = run_rerank(retrieval, "abcd", spoil, batch_size=2)
        assert_equal(
            f"{title}，已经拿到的分数也不能用",
            expected=(list("abcd"), True),
            actual=(list(result.ids), result.degraded),
        )
    result, _ = run_rerank(retrieval, "abcd", crash, depth=2)
    assert_equal(
        "榜上有 4 条、depth = 2，降级时要交回整张榜，不能只剩前 2 条",
        expected=(list("abcd"), True),
        actual=(list(result.ids), result.degraded),
    )
