"""用单独的制度与回放片段检查评分行为。"""

import json
from dataclasses import asdict, replace
from functools import partial
from types import ModuleType
from typing import Any

from lesson_kit import assert_equal, assert_raises, call_within, import_target


def score(numerator: float, denominator: int) -> dict[str, float | int | None]:
    return dict(
        numerator=numerator,
        denominator=denominator,
        value=numerator / denominator if denominator else None,
    )


A = ("handbook", "2027-01", "铁路")
B = ("handbook", "2027-01", "时限")
OLD = ("handbook", "2026-01", "铁路")


def models() -> ModuleType:
    return import_target("eval_types")


def test_ranked_recall(evaluation: ModuleType) -> None:
    """限取前 k 个排名位置，命中的证据只计一次并区分版本"""
    for k, hits in [(1, 0), (3, 1), (4, 2), (9, 2)]:
        assert_equal(
            f"排名为旧版、铁路、铁路、时限，检查前 {k} 项",
            expected=score(hits, 2),
            actual=call_within(
                partial(evaluation.recall_at_k, frozenset({A, B}), (OLD, A, A, B), k), seconds=2
            ),
        )
    assert_equal(
        "没有候选但有标准证据，召回是 0",
        expected=score(0, 2),
        actual=evaluation.recall_at_k(frozenset({A, B}), (), 1),
    )


def test_recall_empty(evaluation: ModuleType) -> None:
    """没有标注证据时召回不可计算，k 小于 1 时报错"""
    assert_equal(
        "无证据题在 Recall@k 中没有分母",
        expected=score(0, 0),
        actual=evaluation.recall_at_k(frozenset(), (A,), 1),
    )
    for k in (0, -2):
        assert_raises(
            ValueError,
            partial(evaluation.recall_at_k, frozenset(), (), k),
            note=f"k={k} 不表示有效的排名窗口",
        )


def test_citations(evaluation: ModuleType) -> None:
    """只接受前 k 个证据中的原文引用，身份、标题和位置都须匹配"""
    m = models()
    text = "🚆 乘车限二等座。"
    original = m.Citation(A[0], "现行手册", A[1], A[2], 14, 17, "二等座")
    sources = {A: m.Source("现行手册", 9, text), OLD: m.Source("旧手册", 9, text)}

    def run(citations: tuple[Any, ...], top_k: tuple[Any, ...] = (A,)) -> bool | None:
        observed = m.Observation((A, OLD), m.Answer("answered", "二等座", citations=citations))
        result: bool | None = evaluation.citations_valid(observed, top_k, sources)
        return result

    assert_equal("正确的三字引用从整份原文索引 14 开始", expected=True, actual=run((original,)))
    for note, bad in [
        ("标题被替换", replace(original, title="新版手册")),
        ("旧版本虽存在，但不在本次前 k 项", replace(original, version=OLD[1], title="旧手册")),
        ("标题、版本和章节都匹配，但文档 ID 不同", replace(original, doc_id="another-handbook")),
        ("短章名与来源键不一致", replace(original, section="铁")),
        ("引文出自当前章节，但指定的位置不对", replace(original, start=13)),
        ("切片会自动截短，越过章尾仍须拒绝", replace(original, end=90, quote="二等座。")),
        ("引用位置在章节起点前", replace(original, start=8)),
        ("起止相同，即使引文也是空串", replace(original, start=14, end=14, quote="")),
        ("位置正确但引文内容不一致", replace(original, quote="一等座")),
    ]:
        assert_equal(note, expected=False, actual=run((original, bad)))
    assert_equal("排名之外的来源不能引用", expected=False, actual=run((original,), (OLD,)))
    assert_equal("作答但没有任何引用", expected=False, actual=run(()))
    refused = m.Observation((), m.Answer("refused", None, "no_evidence"))
    assert_equal(
        "拒答题不检查引用", expected=None, actual=evaluation.citations_valid(refused, (), sources)
    )


def test_faithfulness(evaluation: ModuleType) -> None:
    """按人工标注统计有证据支持的主张，未标注和拒答不计分"""
    m = models()
    answered = m.Observation((A,), m.Answer("answered", "二等座和午餐都能报销。"))
    for observation, expected in [
        (answered, score(0, 0)),
        (replace(answered, claim_support=()), score(0, 0)),
        (replace(answered, claim_support=(True, False, True)), score(2, 3)),
        (replace(answered, claim_support=(False,)), score(0, 1)),
        (m.Observation((), m.Answer("refused", None, "ambiguous"), (True,)), score(0, 0)),
    ]:
        assert_equal(
            "只按这份作答的人工标签计数",
            expected=expected,
            actual=evaluation.faithfulness(observation),
        )


def test_refusal_reason(evaluation: ModuleType) -> None:
    """应拒答题同时核对拒答状态与原因，应作答题不混入拒答指标"""
    m = models()
    expected = m.Case("no-answer", "适用哪个版本？", frozenset(), "ambiguous")
    for note, answer, result in [
        ("因歧义拒答才命中", m.Answer("refused", None, "ambiguous"), True),
        ("拒答状态正确，原因不一致仍失败", m.Answer("refused", None, "no_evidence"), False),
        ("即使原因写对，实际作答仍失败", m.Answer("answered", "都能用。", "ambiguous"), False),
        ("实际作答且未给出原因也计作失败", m.Answer("answered", "都能用。"), False),
        ("拒答未给出预期原因", m.Answer("refused", None), False),
    ]:
        actual = evaluation.refusal_correct(expected, m.Observation((), answer))
        assert_equal(note, expected=result, actual=actual)
    assert_equal(
        "有证据却拒答要看应作答覆盖",
        expected=None,
        actual=evaluation.refusal_correct(
            replace(expected, expected_refusal=None),
            m.Observation((), m.Answer("refused", None, "no_evidence")),
        ),
    )


def test_case_records(evaluation: ModuleType) -> None:
    """逐题记录按题集顺序输出，保留排名窗口、标注和分项明细"""
    m = models()
    cases = [
        m.Case("z", "能报哪种票？", frozenset({A, B}), None),
        m.Case("a", "能报夜宵吗？", frozenset(), "no_evidence"),
    ]
    citations = (
        m.Citation(A[0], "现行手册", A[1], A[2], 2, 5, "二等座"),
        m.Citation(B[0], "现行手册", B[1], B[2], 10, 12, "十日"),
    )
    sources = {A: m.Source("现行手册", 2, "二等座"), B: m.Source("现行手册", 10, "十日内提交")}
    observations = {
        "a": m.Observation((B,), m.Answer("refused", None, "no_evidence")),
        "z": m.Observation(
            (A, A, B), m.Answer("answered", "二等座。", citations=citations), (True,)
        ),
    }
    report = call_within(
        lambda: evaluation.build_report(cases, observations, sources, 2), seconds=2
    )
    data = json.loads(json.dumps(report, allow_nan=False))
    assert_equal("记录本次采用的排名窗口", expected=2, actual=data["k"])
    assert_equal(
        "按题集次序关联 ID，不按回放字典顺序配对",
        expected=["z", "a"],
        actual=[row["id"] for row in data["cases"]],
    )
    row = data["cases"][0]
    assert_equal(
        "逐题报告保留回答给出的完整引用，以便复查失败原因",
        expected=[asdict(citation) for citation in citations],
        actual=row["citations"],
    )
    assert_equal("原始回答没有引用时保留空列表", expected=[], actual=data["cases"][1]["citations"])
    assert_equal(
        "只保留第一个问题对应的前两项排名，可复算且不提前去重",
        expected=[list(A), list(A)],
        actual=row["top_k"],
    )
    assert_equal(
        "标签保留了排序后的证据需求",
        expected=[list(key) for key in sorted([A, B])],
        actual=row["relevant"],
    )
    assert_equal(
        "第二条引文的证据排在第 3 位，只有前 2 项可用于校验引用",
        expected=False,
        actual=row["citations_valid"],
    )
    assert_equal(
        "逐题报告包含三个维度的原始判断",
        expected=[
            "能报哪种票？",
            "answered",
            "二等座。",
            None,
            None,
            score(1, 2),
            [True],
            score(1, 1),
            None,
        ],
        actual=[
            row[key]
            for key in (
                "question",
                "status",
                "answer",
                "reason",
                "expected_refusal",
                "recall",
                "claim_support",
                "faithfulness",
                "refusal_correct",
            )
        ],
    )


def test_summary(evaluation: ModuleType) -> None:
    """汇总按各自口径计算，召回逐题平均，忠实度按主张统计"""
    m = models()
    cases = [
        m.Case("both", "车票与期限？", frozenset({A, B}), None),
        m.Case("one", "车票？", frozenset({A}), None),
        m.Case("missed", "什么时候交？", frozenset({B}), None),
        m.Case("unknown", "能报餐费吗？", frozenset(), "no_evidence"),
        m.Case("ambiguous", "按哪个版本？", frozenset(), "ambiguous"),
        m.Case("wrong", "可自定上限吗？", frozenset(), "no_evidence"),
    ]
    observations = {
        "both": m.Observation((A,), m.Answer("answered", "答甲"), (True, False, False)),
        "one": m.Observation(
            (A,),
            m.Answer(
                "answered",
                "答乙",
                citations=(m.Citation(A[0], "新手册", A[1], A[2], 2, 4, "现行"),),
            ),
            (True,),
        ),
        "missed": m.Observation((A,), m.Answer("refused", None, "no_evidence")),
        "unknown": m.Observation((), m.Answer("refused", None, "no_evidence")),
        "ambiguous": m.Observation((), m.Answer("refused", None, "no_evidence")),
        "wrong": m.Observation((), m.Answer("answered", "随意")),
    }
    report = evaluation.build_report(cases, observations, {A: m.Source("新手册", 2, "现行")}, 1)
    metrics = {
        "recall_at_k": ("平均召回按有金标题目平均，召回为 0 的题也计入", score(1.5, 3)),
        "valid_citation_rate": ("引用通过率以实际作答题数为分母", score(1, 3)),
        "faithfulness": ("忠实度以人工标注的主张数为分母", score(2, 4)),
        "refusal_accuracy": ("应拒答准确率以所有应拒答题数为分母", score(1, 3)),
        "answer_coverage": ("应作答覆盖率以应作答题数为分母，只数其中实际作答的题", score(2, 3)),
    }
    summary = report["summary"]
    for key, (note, expected) in metrics.items():
        assert_equal(note, expected=expected, actual=summary.get(key))
    assert_equal("汇总包含约定的五项指标", expected=set(metrics), actual=set(summary))


def test_report_edges(evaluation: ModuleType) -> None:
    """空分母输出 null，题目与回放 ID 不一一对应时拒绝统计"""
    m = models()
    keys = (
        "recall_at_k",
        "valid_citation_rate",
        "faithfulness",
        "refusal_accuracy",
        "answer_coverage",
    )
    empty = evaluation.build_report([], {}, {}, 1)
    assert_equal(
        "没有任何题目时，五项指标均不可计算",
        expected={"k": 1, "cases": [], "summary": dict.fromkeys(keys, score(0, 0))},
        actual=empty,
    )
    assert_raises(
        ValueError, lambda: evaluation.build_report([], {}, {}, 0), note="空题集也要求有效的 k"
    )
    case = m.Case("a", "期限？", frozenset({A}), None)
    observed = m.Observation((), m.Answer("refused", None, "no_evidence"))
    for cases, observations in [
        ([case], {}),
        ([], {"a": observed}),
        ([case, case], {"a": observed}),
        ([case], {"b": observed}),
    ]:
        assert_raises(
            ValueError,
            partial(evaluation.build_report, cases, observations, {}, 1),
            note="有漏题、额外记录、重复题目或错配 ID 时不能给统计值",
        )
