"""压缩上下文：移走大结果，清掉旧结果，删掉最旧的消息并留下摘要。"""

# region imports
import json
from collections.abc import Sequence
from dataclasses import replace

from chat import ChatMessage, ModelError
from context import (
    Context,
    Count,
    InputTooLarge,
    Protect,
    Round,
    Window,
    nothing,
    size,
    state_message,
    summary_message,
)
from store import Store, saved_in
from summary import Summarize, transcript

# endregion imports


# region measure
def measure(context: Context, count: Count) -> dict[str, int]:
    """每一部分占多少。各项加起来等于总数。"""
    current = context.current
    return {
        "系统提示": count(context.system),
        "摘要": 0 if context.summary is None else count(summary_message(context.summary)),
        "旧轮次": sum(count(message) for old in context.rounds for message in old),
        "当前提问": sum(count(m) for m in current if m["role"] == "user"),
        "当前轮的回复和调用": sum(count(m) for m in current if m["role"] == "assistant"),
        "当前轮的工具结果": sum(count(m) for m in current if m["role"] == "tool"),
        "当前状态": 0 if context.state is None else count(state_message(context.state)),
    }


# endregion measure


# region offload
def offload(message: ChatMessage, store: Store, longest: int, excerpt: int = 200) -> ChatMessage:
    """工具结果超过 longest 个字，就把原文存起来，消息里只留开头和编号。"""
    content = message["content"] or ""
    if len(content) <= longest:
        return message
    short = {"saved": store.save(content), "total": len(content), "excerpt": content[:excerpt]}
    return {**message, "content": json.dumps(short, ensure_ascii=False)}


# endregion offload


# region clear
def clear_result(message: ChatMessage, store: Store) -> ChatMessage:
    """把一条结果换成编号。本来就很短的不换。"""
    content = message["content"] or ""
    saved = saved_in(content)
    if saved is None or saved not in store.texts:  # 工具自己的结果里也可能有 saved 字段
        saved = store.save(content)
    short = json.dumps({"saved": saved, "note": "已移出上下文，需要时重新读取"}, ensure_ascii=False)
    return {**message, "content": short} if len(short) < len(content) else message


def clear_results(context: Context, keep: int, store: Store, protect: Protect = nothing) -> Context:
    """除了最近 keep 组，其他工具结果都换成编号。调用和结果一条都不少。"""
    turns = [*context.rounds, context.current]
    groups = sum(1 for turn in turns for message in turn if message.get("tool_calls"))
    left = groups - keep  # 还有几组要清

    cleared: list[Round] = []
    for turn in turns:
        messages: list[ChatMessage] = []
        for message in turn:
            if message.get("tool_calls"):
                left -= 1
            if message["role"] == "tool" and left >= 0 and not protect(message):
                message = clear_result(message, store)
            messages.append(message)
        cleared.append(tuple(messages))
    return replace(context, rounds=tuple(cleared[:-1]), current=cleared[-1])


# endregion clear


# region groups
def split_groups(current: Round) -> tuple[Round, list[Round]]:
    head: list[ChatMessage] = []
    groups: list[list[ChatMessage]] = []
    for message in current:
        if message.get("tool_calls"):
            groups.append([message])
        elif groups:
            groups[-1].append(message)
        else:
            head.append(message)
    return tuple(head), [tuple(group) for group in groups]


# endregion groups


# region drop
def drop_oldest(
    context: Context, target: int, count: Count, protect: Protect = nothing
) -> tuple[Context, Round]:
    """先算好每一段多大，再决定哪几段不要。"""
    question, groups = split_groups(context.current)
    units = [*context.rounds, *groups]
    droppable = len(context.rounds) + max(0, len(groups) - 1)
    over = size(context, count) - target
    gone: set[int] = set()
    for index, unit in enumerate(units[:droppable]):
        if over <= 0:
            break
        if not any(protect(message) for message in unit):
            over -= sum(map(count, unit))
            gone.add(index)
    left = [unit if index not in gone else () for index, unit in enumerate(units)]
    rounds = tuple(unit for unit in left[: len(context.rounds)] if unit)
    current = (*question, *(message for unit in left[len(context.rounds) :] for message in unit))
    removed = tuple(message for index in sorted(gone) for message in units[index])
    return replace(context, rounds=rounds, current=current), removed


# endregion drop


# region summarize
def restore(message: ChatMessage, store: Store, longest: int = 1500) -> ChatMessage:
    """已经换成编号的结果，换回原文再交给模型概括。太长的只取开头。"""
    saved = saved_in(message["content"] or "")
    if saved is None or saved not in store.texts:
        return message
    return {**message, "content": store.texts[saved][:longest]}


async def write_summary(
    old: str | None,
    removed: Sequence[ChatMessage],
    summarize: Summarize,
    longest: int,
    count: Count,
    store: Store,
) -> str | None:
    """概括上一份摘要和要移除的消息。请求失败、内容为空或太长，都返回 None。"""
    try:
        material = transcript(old, [restore(message, store) for message in removed])
        summary = (await summarize(material)).strip()
    except ModelError:
        return None
    if not summary or count(summary_message(summary)) > longest:
        return None
    return summary


# endregion summarize


# region put-summary
NOT_SUMMARIZED = "（还有较早的消息已移除，没有生成摘要。）"


async def put_summary(
    context: Context,
    kept: Context,
    removed: Round,
    window: Window,
    count: Count,
    store: Store,
    summarize: Summarize,
) -> Context:
    """给删过的 kept 放上摘要。摘要失败又还放得下，就退回没有删过的 context。"""
    old = context.summary
    summary = await write_summary(old, removed, summarize, window.summary, count, store)
    if summary is None:
        used = size(context, count)
        if used <= window.limit:  # 再涨一半才重试，免得每一步都白花一次请求
            return replace(context, retry_at=(used + window.limit) // 2)
        summary = (old or "").removesuffix(NOT_SUMMARIZED) + NOT_SUMMARIZED
    return replace(kept, summary=summary, retry_at=0)


# endregion put-summary


# region fit
async def fit(
    context: Context,
    window: Window,
    count: Count,
    store: Store,
    summarize: Summarize,
    *,
    protect: Protect = nothing,
) -> Context:
    """每次请求之前调用。没超过触发线就原样返回，超过了就压缩到目标线以下。"""
    if size(context, count) <= max(window.trigger, context.retry_at):
        return context

    context = clear_results(context, window.keep, store, protect)
    if size(context, count) <= max(window.target, context.retry_at):
        return context

    bare = replace(context, summary=None)
    kept, removed = drop_oldest(bare, window.target - window.summary, count, protect)
    if removed:
        context = await put_summary(context, kept, removed, window, count, store, summarize)

    if size(context, count) > window.limit:
        raise InputTooLarge("系统提示、当前提问、最近一组往返和受保护的内容加起来已经放不下")
    return context


# endregion fit
