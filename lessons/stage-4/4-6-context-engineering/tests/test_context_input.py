"""按完整请求检查裁剪、业务状态和公共前缀。"""

from __future__ import annotations

from collections.abc import Callable
from functools import partial
from types import ModuleType
from typing import TYPE_CHECKING

from lesson_kit import assert_equal, assert_raises, call_within

if TYPE_CHECKING:
    from context_input import Approval, Fact, Request, Round


def measure(request: Request) -> int:
    """历史非空时外壳占 11 个单位，摘要字段自身占 1 个单位。"""
    messages = (*request.rounds, request.current)
    return (
        len(request.system)
        + sum(
            1 + len(message.content) + 6 * len(message.tool_calls)
            for group in messages
            for message in group
        )
        + (11 if request.rounds else 0)
        + sum(len(entry.call_id) + len(entry.status) for entry in request.approvals)
        + sum(len(fact.source) + len(fact.text) for fact in request.facts)
        + (len(request.summary) + 1 if request.summary is not None else 0)
    )


def build(
    target: ModuleType,
    history: tuple[Round, ...],
    current: Round,
    budget: int,
    *,
    count: Callable[[Request], int] = measure,
    approvals: tuple[Approval, ...] = (),
    facts: tuple[Fact, ...] = (),
    summary: str | None = None,
) -> Request:
    result: Request = call_within(
        lambda: target.build_request(
            "复查来源",
            history,
            current,
            input_budget=budget,
            count=count,
            approvals=approvals,
            facts=facts,
            summary=summary,
        ),
        seconds=1,
    )
    return result


def tool_round(
    target: ModuleType, user_text: str, result_text: str, call_prefix: str = ""
) -> Round:
    call = target.ToolCall
    message = target.Message
    first, second, third = (call_prefix + number for number in ("1", "2", "3"))
    return (
        message("user", user_text),
        message("assistant", "", (call(second, "lookup", "{}"), call(first, "lookup", "{}"))),
        message("tool", result_text, tool_call_id=first),
        message("tool", "已找到", tool_call_id=second),
        message("assistant", "", (call(third, "compare", '{"with":"B"}'),)),
        message("tool", "相同", tool_call_id=third),
        message("assistant", "完成"),
    )


def test_keep_newest_complete_rounds(context_input: ModuleType) -> None:
    """按原顺序保留预算内连续的最近完整轮次"""
    target = context_input
    message = target.Message
    early = (message("user", "甲"), message("assistant", "已回复"))
    oversized = tool_round(target, "查旧批次", "旧数据" * 80, "old-")
    recent = tool_round(target, "查近两期", "新数据")
    newest = (message("user", "继续比较"), message("assistant", "有差异"))
    current = (message("user", "补上来源"),)
    history = (early, oversized, recent, newest)
    expected = (recent, newest)
    budget = measure(target.Request("复查来源", expected, (), (), None, current))
    result = build(target, history, current, budget)
    assert_equal(
        "从最老一轮开始移除；保住同一轮里的调用、全部结果和最终回复",
        expected=expected,
        actual=result.rounds,
    )
    gap_budget = measure(target.Request("复查来源", (early, *expected), (), (), None, current))
    assert_equal(
        "很长的中间轮次被移除后，不能跳过它把更老的一轮重新拼进历史",
        expected=expected,
        actual=build(target, history, current, gap_budget).rounds,
    )
    assert_equal(
        "预算充足时保留所有轮次",
        expected=history,
        actual=build(target, history, current, 10_000).rounds,
    )
    required = target.Request("复查来源", (), (), (), None, current)
    early_only = target.Request("复查来源", (early,), (), (), None, current)
    assert_equal(
        "最近一轮也放不下时，即使更早的一轮能放下，仍应清空已结束的历史",
        expected=required,
        actual=build(target, (early, oversized), current, measure(early_only)),
    )


def test_protect_current_and_system(context_input: ModuleType) -> None:
    """系统约束和当前轮完整保留，必留内容超限时报错"""
    target = context_input
    current = tool_round(target, "当前提问", "查询结果")[:-1]
    prior = ((target.Message("user", "上一次"), target.Message("assistant", "回答")),)
    required = target.Request("复查来源", (), (), (), None, current)
    limit = measure(required)
    result = build(target, prior, current, limit)
    assert_equal(
        "预算恰好够时可移除全部已结束历史，当前轮的工具往返也要保留",
        expected=required,
        actual=result,
    )
    assert_raises(
        target.InputTooLarge,
        lambda: build(target, prior, current, limit - 1),
        note="全部历史已移除仍超预算时，阻止调用方发送请求",
    )


def test_use_injected_count(context_input: ModuleType) -> None:
    """使用传入的计数器判断完整请求是否超出预算"""
    target = context_input
    message = target.Message
    current = (message("user", "下一题"),)
    history = ((message("user", "先前提问"), message("assistant", "先前回复")),)

    def with_history_fee(request: Request) -> int:
        return 14 if request.rounds else 3

    def flat_fee(request: Request) -> int:
        return 8

    assert_equal(
        "同一输入预算下，计数器报历史装不下时须清掉历史",
        expected=(),
        actual=build(target, history, current, 8, count=with_history_fee).rounds,
    )
    assert_equal(
        "计数器报完整输入刚好够时仍应保留历史",
        expected=history,
        actual=build(target, history, current, 8, count=flat_fee).rounds,
    )


def test_preserve_approval_and_facts(context_input: ModuleType) -> None:
    """裁剪后保留确认状态与带来源的事实，摘要单独保存"""
    target = context_input
    message = target.Message
    approvals = (
        target.Approval("x7", "denied"),
        target.Approval("z9", "approved"),
        target.Approval("p4", "pending"),
    )
    facts = (
        target.Fact("receipt-7", "应付 17 元"),
        target.Fact("receipt-8", "已付 25 元"),
    )
    summary = "我记得 x7 可以执行，应付 90 元。"
    current = (message("user", "现在能执行吗？"),)
    polished = target.Request("复查来源", (), approvals, facts, summary, current)
    result = build(
        target,
        (tool_round(target, "处理付款", "历史很长" * 20),),
        current,
        measure(polished),
        approvals=approvals,
        facts=facts,
        summary=summary,
    )
    assert_equal(
        "历史被移除后，原样保留上游状态、来源和摘要三个字段",
        expected=polished,
        actual=result,
    )


def test_measure_required_state(context_input: ModuleType) -> None:
    """确认状态和事实占用必留预算"""
    target = context_input
    current = (target.Message("user", "查草稿"),)
    approvals = (target.Approval("draft-long-id", "pending"),)
    facts = (target.Fact("r:17", "需要人工核对"),)
    required = target.Request("复查来源", (), approvals, facts, None, current)
    limit = measure(required)
    assert_equal(
        "历史为空且必留状态刚好装下时返回完整请求",
        expected=required,
        actual=build(target, (), current, limit, approvals=approvals, facts=facts),
    )
    history = ((target.Message("user", "好"), target.Message("assistant", "好")),)
    assert_equal(
        "确认状态和事实填满预算时，移除历史并保留所有必留字段",
        expected=required,
        actual=build(target, history, current, limit, approvals=approvals, facts=facts),
    )
    assert_raises(
        target.InputTooLarge,
        lambda: build(target, (), current, limit - 1, approvals=approvals, facts=facts),
        note="空历史也要计算确认状态、事实和来源，超预算时不能把它们删掉",
    )


def test_summary_fills_remaining_budget(context_input: ModuleType) -> None:
    """先保留最近轮次，剩余预算放不下摘要时省略摘要"""
    target = context_input
    history = (tool_round(target, "查来源", "保留结果"),)
    current = (target.Message("user", "整理一下"),)
    full = target.Request("复查来源", history, (), (), "旧查询的摘要", current)
    result = build(target, history, current, measure(full), summary=full.summary)
    assert_equal("摘要刚好装得下时保留", expected=full, actual=result)
    tight = build(target, history, current, measure(full) - 1, summary=full.summary)
    assert_equal(
        "只差一个单位时整段省去摘要，最近轮次和当前轮保持原样",
        expected=(history, current, None),
        actual=(tight.rounds, tight.current, tight.summary),
    )
    empty = target.Request("复查来源", history, (), (), "", current)
    empty_result = build(target, history, current, measure(empty), summary="")
    assert_equal(
        "传入空字符串且完整请求仍在预算内时，原样保留摘要",
        expected="",
        actual=empty_result.summary,
    )
    assert_equal("放入空摘要后也要保留请求其余字段", expected=empty, actual=empty_result)
    assert_equal(
        "即使摘要为空字符串，完整请求超限时也要省略它",
        expected=None,
        actual=build(target, history, current, measure(empty) - 1, summary="").summary,
    )


def test_prefix_stops_on_first_difference(context_input: ModuleType) -> None:
    """公共前缀从第一片开始比较，遇到不同便停止"""
    for left, right, expected in (
        (("a", "b", "c"), ("a", "d", "c"), 1),
        (("a", "b"), ("a", "b", "c"), 2),
        (("a", "b", "c"), ("a", "b"), 2),
        (("ab", "c"), ("a", "bc"), 0),
        (("a", "b"), ("a", "b"), 2),
        ((), ("a", "b"), 0),
    ):
        actual = call_within(partial(context_input.shared_prefix, left, right), seconds=1)
        assert_equal(
            f"比较 {left!r} 与 {right!r}，只数从第一片起连续一样的片",
            expected=expected,
            actual=actual,
        )
