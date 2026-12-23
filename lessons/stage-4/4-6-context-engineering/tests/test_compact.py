from __future__ import annotations

import asyncio
import json
from collections.abc import Coroutine
from copy import deepcopy
from types import ModuleType
from typing import Any

from fakes import (
    SYSTEM,
    Writer,
    check_pairs,
    count,
    flat,
    group,
    ids_of,
    reply,
    total,
    user,
)
from lesson_kit import assert_equal, assert_raises, call_within, import_target, start_mock_llm


def go(coroutine: Coroutine[Any, Any, Any]) -> Any:
    return call_within(lambda: asyncio.run(coroutine), seconds=5)


def saved_id(message: Any) -> Any:
    return call_within(lambda: import_target("store").saved_in(message["content"]), seconds=2)


def test_measure(compact: ModuleType, context: ModuleType) -> None:
    """按来源统计占用，各项加起来等于总数"""
    value = context.Context(
        SYSTEM,
        summary="之前比较过两个月。",
        rounds=((user("你好"), reply("你好。")), (user("查一月"), *group("a"), reply("一月 337"))),
        current=(user("比较二月和三月"), *group("b", "c"), *group("d")),
        state="- 调用 x 的确认状态：pending",
    )
    parts = compact.measure(value, count)
    assert_equal(
        "各项之和，应等于全部消息的总数", expected=total(context, value), actual=sum(parts.values())
    )
    assert_equal(
        "旧轮次、当前轮的回复和调用、当前轮的工具结果",
        expected=(
            sum(map(count, flat(value.rounds))),
            sum(count(m) for m in value.current if m["role"] == "assistant"),
            sum(count(m) for m in value.current if m["role"] == "tool"),
        ),
        actual=(parts["旧轮次"], parts["当前轮的回复和调用"], parts["当前轮的工具结果"]),
    )
    empty = compact.measure(context.Context(SYSTEM, current=(user("你好"),)), count)
    assert_equal(
        "没有摘要也没有状态时，这两项占多少",
        expected=(0, 0),
        actual=(empty["摘要"], empty["当前状态"]),
    )


def test_offload(compact: ModuleType, store: Any) -> None:
    """太长的工具结果只留开头和编号，按编号能读回原文"""
    long = group("a", length=900)[1]
    short = group("b", length=50)[1]
    before = deepcopy(long)
    result = compact.offload(long, store, 300)
    assert_equal("没超过 300 个字的结果", expected=short, actual=compact.offload(short, store, 300))
    assert_equal(
        "900 个字的结果：长度小于 400，role 和 tool_call_id 不变",
        expected=(True, "tool", "a"),
        actual=(len(result["content"]) < 400, result["role"], result.get("tool_call_id")),
    )
    assert_equal("消息里留着原文的开头", expected=True, actual="a 的月报" in result["content"])
    assert_equal(
        "按消息里的编号，能在 store 里找到原文",
        expected=before["content"],
        actual=store.texts.get(saved_id(result)),
    )
    assert_equal("传进来的消息不应该被改动", expected=before, actual=long)


def test_clear_results(compact: ModuleType, context: ModuleType, store: Any) -> None:
    """旧的工具结果换成编号，最近几组保留原文，调用和结果一条不少"""
    big = compact.offload(group("big", length=900)[1], store, 300)
    first = (user("查一月"), group("big")[0], big, *group("a"), reply("好"))
    tiny = group("tiny", length=8)
    current = (user("比较"), *tiny, *group("b", "c"), *group("d"), *group("e", "f"))
    value = context.Context(SYSTEM, rounds=(first,), current=current)
    before = context.to_messages(value)
    cleared = compact.clear_results(value, 2, store)
    after = context.to_messages(cleared)
    check_pairs(after, "清理之后")
    assert_equal(
        "消息的条数、角色和顺序都不变",
        expected=[(m["role"], m.get("tool_call_id")) for m in before],
        actual=[(m["role"], m.get("tool_call_id")) for m in after],
    )
    kept = [
        m["tool_call_id"]
        for old, m in zip(before, after, strict=True)
        if old == m and "tool_call_id" in m
    ]
    assert_equal(
        "6 组往返，keep=2：原样保留的结果（tiny 只有 8 个字，换成编号反而更长）",
        expected=["tiny", "d", "f", "e"],
        actual=kept,
    )
    originals = {m["tool_call_id"]: m["content"] for m in before if m["role"] == "tool"}
    for message in after:
        if message["role"] == "tool" and message["tool_call_id"] in ("a", "b", "c"):
            assert_equal(
                f"按 {message['tool_call_id']} 的编号，能在 store 里找到原文",
                expected=originals[message["tool_call_id"]],
                actual=store.texts.get(saved_id(message)),
            )
    assert_equal(
        "已经移走原文的结果再清理一次，编号仍指向最初的原文",
        expected=group("big", length=900)[1]["content"],
        actual=store.texts.get(saved_id(after[3])),
    )
    assert_equal(
        "对清理过的上下文再清理一次，结果不变",
        expected=after,
        actual=context.to_messages(compact.clear_results(cleared, 2, store)),
    )
    # 工具自己的结果里正好有 saved 字段，它不是 store 的编号
    call, result = group("file")
    result["content"] = json.dumps({"saved": "/data/report.pdf", "text": "正文" * 200})
    value = context.Context(SYSTEM, current=(user("存文件"), call, result, *group("next")))
    after = context.to_messages(compact.clear_results(value, 1, store))
    assert_equal(
        "工具自己的结果里有 saved 字段：清理之后，仍能在 store 里找到这条结果的原文",
        expected=result["content"],
        actual=store.texts.get(saved_id(after[3])),
    )


def test_drop_oldest(compact: ModuleType, context: ModuleType) -> None:
    """从最旧的开始删，先删整轮，再删当前轮的旧往返，至少留最近一组"""
    rounds = tuple((user(f"问{i}"), *group(f"r{i}"), reply(f"答{i}")) for i in range(3))
    current = (user("现在的问题"), *group("x", "y"), *group("z"), *group("last"))
    value = context.Context(SYSTEM, rounds=rounds, current=current, state="等待确认")
    everything = total(context, value)
    middle = sum(map(count, flat(rounds[:2])))
    inside = sum(map(count, (*flat(rounds), *group("x", "y"))))
    for title, target, left in (
        ("正好放得下", everything, ["r0", "r1", "r2", "y", "x", "z", "last"]),
        ("少 1，要删最旧的一轮", everything - 1, ["r1", "r2", "y", "x", "z", "last"]),
        ("要删两轮", everything - middle, ["r2", "y", "x", "z", "last"]),
        ("旧轮次删完，还要删当前轮的第一组", everything - inside, ["z", "last"]),
        ("怎样都放不下", 0, ["last"]),
    ):
        kept, removed = compact.drop_oldest(value, target, count)
        messages = context.to_messages(kept)
        check_pairs(messages, title)
        assert_equal(f"{title}：还留着的工具结果", expected=left, actual=ids_of(messages))
        assert_equal(
            f"{title}：系统提示、当前提问和当前状态都还在",
            expected=(SYSTEM, user("现在的问题"), "等待确认"),
            actual=(messages[0], kept.current[0], kept.state),
        )
        gone = [m for m in context.to_messages(value) if m not in messages]
        assert_equal(f"{title}：第二个返回值是删掉的消息", expected=gone, actual=list(removed))


def long_context(context: ModuleType, groups: int = 12) -> Any:
    rounds = tuple((user(f"旧问题{i}"), reply(f"旧回答{i}".ljust(100, "。"))) for i in range(3))
    current = (user("把每个月的收入列出来"), *flat(group(f"c{i}") for i in range(groups)))
    return context.Context(SYSTEM, rounds=rounds, current=current, state="没有待确认的调用")


def test_fit_order(compact: ModuleType, context: ModuleType, store: Any) -> None:
    """没超过触发线就原样返回；超过了先清旧结果，不够再删最旧的消息"""
    value = long_context(context)
    before = total(context, value)
    window = context.Window(limit=9000, trigger=before, target=100, summary=80, keep=2)
    writer = Writer()
    fitted = go(compact.fit(value, window, count, store, writer))
    assert_equal(
        f"现在是 {before}，触发线也是 {before}，应原样返回",
        expected=context.to_messages(value),
        actual=context.to_messages(fitted),
    )
    window = context.Window(limit=9000, trigger=before - 1, target=before - 500, summary=80, keep=2)
    fitted = go(compact.fit(value, window, count, store, writer))
    assert_equal(
        "超过触发线，清掉旧结果就够了：旧轮次还有几轮，结果还有几条，请求了几次摘要",
        expected=(3, 12, 0),
        actual=(len(fitted.rounds), len(ids_of(fitted.current)), len(writer.materials)),
    )
    window = context.Window(limit=9000, trigger=before - 1, target=1150, summary=80, keep=2)
    fitted = go(compact.fit(value, window, count, store, writer))
    check_pairs(context.to_messages(fitted), "压缩之后")
    assert_equal(
        "清掉旧结果还不够：总数不超过目标线，最近两组的结果是原文",
        expected=(True, value.current[-4:]),
        actual=(total(context, fitted) <= 1150, fitted.current[-4:]),
    )


def test_fit_limits(compact: ModuleType, context: ModuleType, store: Any) -> None:
    """受保护的消息不清也不删；到不了目标线但没超过上限可以发，超过上限就报错"""
    current = (user("总结这份材料"), *group("only", length=600))
    value = context.Context(SYSTEM, current=current, state="没有待确认的调用")
    size = total(context, value)
    window = context.Window(limit=size, trigger=300, target=200, summary=50, keep=1)
    fitted = go(compact.fit(value, window, count, store, Writer()))
    assert_equal(
        f"只有一组往返，共 {size}，目标线 200，上限 {size}：没有可以删的，原样发出",
        expected=context.to_messages(value),
        actual=context.to_messages(fitted),
    )
    window = context.Window(limit=size - 1, trigger=300, target=200, summary=50, keep=1)
    assert_raises(
        context.InputTooLarge,
        lambda: go(compact.fit(value, window, count, store, Writer())),
        note=f"上限改成 {size - 1}，应该抛出 InputTooLarge，不能悄悄删掉当前提问或最近的结果",
    )

    value = long_context(context)
    rule, finding = value.rounds[1][0], value.current[8]
    pinned = (rule["content"], finding["content"])  # 第二轮的提问，和当前轮第四组的结果

    def protect(message: Any) -> bool:
        return message["content"] in pinned

    window = context.Window(limit=9000, trigger=1500, target=1150, summary=120, keep=2)
    writer = Writer()
    fitted = go(compact.fit(value, window, count, store, writer, protect=protect))
    messages = context.to_messages(fitted)
    check_pairs(messages, "保护两条消息再压缩")
    assert_equal(
        "保护一条旧提问和一条较早的工具结果：压缩之后原文都在，别的旧内容照常移除",
        expected=(True, True, True),
        actual=(
            rule in messages,
            finding in messages,
            len(messages) < len(context.to_messages(value)),
        ),
    )
    assert_equal(
        "受保护的内容还在上下文里，不用写进摘要的材料",
        expected=(False, False),
        actual=tuple(any(text in material for material in writer.materials) for text in pinned),
    )
    assert_raises(
        context.InputTooLarge,
        lambda: go(
            compact.fit(
                value,
                context.Window(limit=2000, trigger=1500, target=1150, summary=120, keep=2),
                count,
                store,
                Writer(),
                protect=lambda message: message["role"] == "tool",
            )
        ),
        note="所有工具结果都受保护，上限 2000 放不下，应该抛出 InputTooLarge",
    )


def test_summary(compact: ModuleType, context: ModuleType, store: Any) -> None:
    """删掉的内容先写成摘要，上一份摘要也要一起交给模型，太长的结果只交开头"""
    value = context.replace(long_context(context), summary="目标是找出收入最高的月份。")
    window = context.Window(limit=9000, trigger=1500, target=1150, summary=120, keep=2)
    writer = Writer("一月 337，二月 374。")
    fitted = go(compact.fit(value, window, count, store, writer))
    assert_equal("请求了几次摘要", expected=1, actual=len(writer.materials))
    material = writer.materials[0]
    left = context.to_messages(fitted)
    kept_ids = ids_of(left)
    results = [
        m for m in value.current if m["role"] == "tool" and m["tool_call_id"] not in kept_ids
    ]
    gone = [m["content"] for m in (*flat(value.rounds), *results)]
    assert_equal(
        "交给模型的材料里：有上一份摘要，有删掉的每一句话和每条工具结果的原文",
        expected=(True, True, True),
        actual=(
            "收入最高的月份" in material,
            len(results) > 0,
            all(text in material for text in gone),
        ),
    )
    assert_equal(
        "新的上下文：带着新摘要，总数不超过目标线",
        expected=(True, True),
        actual=("一月 337" in (fitted.summary or ""), total(context, fitted) <= 1150),
    )
    huge = "开头很重要。" + "正文" * 3000
    early = (user("读附件"), *group("huge"), reply("读完了"))
    early[2]["content"] = huge
    writer.materials.clear()
    go(
        compact.fit(
            context.replace(value, rounds=(early, *value.rounds)), window, count, store, writer
        )
    )
    assert_equal(
        "要概括的结果有 6000 多字：材料里有它的开头，没有全文（全带上，这次请求自己也放不下）",
        expected=(True, False),
        actual=("开头很重要" in writer.materials[0], huge in writer.materials[0]),
    )
    window = context.Window(limit=9000, trigger=1500, target=1150, summary=300, keep=2)
    other = go(compact.fit(value, window, count, store, writer))
    assert_equal(
        "给摘要留的份额从 120 加到 300，留下的消息应该更少",
        expected=True,
        actual=len(context.to_messages(other)) < len(left),
    )


def test_summary_failure(
    compact: ModuleType, context: ModuleType, chat: ModuleType, store: Any
) -> None:
    """摘要失败时，还放得下就先不删，也不在下一步就重试；放不下才删，并留下说明"""
    value = context.replace(long_context(context), summary="目标是找出收入最高的月份。")
    lines = {"trigger": 1500, "target": 1150, "summary": 120, "keep": 2}
    for title, result in (
        ("请求失败", chat.ModelError("llm_error", status=500)),
        ("摘要是空的", "  "),
        ("摘要比留的份额还长", "很长" * 200),
    ):
        window, writer = context.Window(limit=9000, **lines), Writer(result)
        fitted = go(compact.fit(value, window, count, store, writer))
        assert_equal(
            f"{title}，没超过上限：旧轮次、工具结果和上一份摘要都还在",
            expected=(3, 12, value.summary),
            actual=(len(fitted.rounds), len(ids_of(fitted.current)), fitted.summary),
        )
        fitted = go(
            compact.fit(context.append(fitted, group("next")), window, count, store, writer)
        )
        assert_equal(
            f"{title}，又多了一组往返，离上限还远：一共请求了几次摘要",
            expected=1,
            actual=len(writer.materials),
        )
        recovered = Writer()
        sizes: list[int] = []  # 重试成功之后，每一步压缩完的总数
        for step in range(200):
            longer = context.append(fitted, group(f"more{step}"))
            fitted = go(compact.fit(longer, window, count, store, recovered))
            if recovered.materials:
                sizes.append(total(context, fitted))
            if len(sizes) == 40:
                break
        assert_equal(
            f"{title}，后来摘要服务恢复了：重试过，之后又按触发线 1500 压缩，总数不超过它",
            expected=(True, True),
            actual=(len(recovered.materials) > 0, max(sizes, default=0) <= 1500),
        )
        fitted = go(
            compact.fit(value, context.Window(limit=1200, **lines), count, store, Writer(result))
        )
        check_pairs(context.to_messages(fitted), title)
        summary = fitted.summary or ""
        assert_equal(
            f"{title}，超过上限 1200：总数在上限内，上一份摘要还在，并且多了一句说明",
            expected=(True, True, True),
            actual=(
                total(context, fitted) <= 1200,
                "收入最高的月份" in summary,
                len(summary) > len(value.summary) and "很长很长" not in summary,
            ),
        )
    assert_raises(
        RuntimeError,
        lambda: go(
            compact.fit(
                value,
                context.Window(limit=9000, **lines),
                count,
                store,
                Writer(RuntimeError("程序写错了")),
            )
        ),
        note="只有 ModelError 是预料之中的失败，其他异常要照常抛出来",
    )

    async def interrupted() -> Any:
        async def stuck(material: str) -> str:
            await asyncio.sleep(60)
            return material

        window = context.Window(limit=9000, **lines)
        async with asyncio.timeout(0.05):
            return await compact.fit(value, window, count, store, stuck)

    assert_raises(
        TimeoutError,
        lambda: go(interrupted()),
        note="写摘要的途中总时限到了：要让任务停下，不能当成摘要失败接着往下跑",
    )


def test_long_task(compact: ModuleType, context: ModuleType, chat: ModuleType, store: Any) -> None:
    """连续 30 次调用的长任务，每次请求都在上限内，严格的模型服务都接受"""
    window = context.Window(limit=2500, trigger=2000, target=1400, summary=150, keep=3)
    writer = Writer("目标：列出每个月的收入。")

    async def play(base_url: str) -> tuple[Any, int, list[str]]:
        model = chat.chat_model(base_url, request_seconds=5)
        value = context.Context(SYSTEM, current=(user("把 30 个月的收入都列出来"),))
        largest, problems = 0, []
        for step in range(30):
            ids = (f"m{step}a", f"m{step}b") if step % 7 == 3 else (f"m{step}",)
            value = context.append(value, group(*ids))
            value = await compact.fit(value, window, count, store, writer)
            messages = context.to_messages(value)
            check_pairs(messages, f"第 {step + 1} 次请求")
            largest = max(largest, sum(map(count, messages)))
            try:
                await model(messages, 100)
            except chat.ModelError as error:
                problems.append(f"第 {step + 1} 次请求：{error}")
        return value, largest, problems

    with start_mock_llm() as server:
        value, largest, problems = go(play(server.base_url))
    assert_equal("模型服务拒绝的请求", expected=[], actual=problems)
    assert_equal("30 次请求里最大的一次，不超过上限 2500", expected=True, actual=largest <= 2500)
    assert_equal(
        "用户的提问和摘要都还在，摘要没有每一步都重写",
        expected=(user("把 30 个月的收入都列出来"), True, True),
        actual=(value.current[0], value.summary is not None, 1 <= len(writer.materials) <= 15),
    )
