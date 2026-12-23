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
    names = {"user": "当前提问", "assistant": "当前轮的回复和调用", "tool": "当前轮的工具结果"}
    parts = dict.fromkeys(("系统提示", "摘要", "旧轮次", *names.values(), "当前状态"), 0)
    parts["系统提示"] = count(context.system)
    if context.summary is not None:
        parts["摘要"] = count(summary_message(context.summary))
    for old in context.rounds:
        parts["旧轮次"] += sum(map(count, old))
    for message in context.current:
        parts[names[message["role"]]] += count(message)
    if context.state is not None:
        parts["当前状态"] = count(state_message(context.state))
    return parts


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
    content = message["content"] or ""
    saved = saved_in(content)
    if saved not in store.texts:
        saved = store.save(content)
    line = json.dumps({"saved": saved, "tip": "用 read_saved 取回"}, ensure_ascii=False)
    if len(line) >= len(content):
        return message
    changed = message.copy()
    changed["content"] = line
    return changed


def clear_results(context: Context, keep: int, store: Store, protect: Protect = nothing) -> Context:
    newest_first = [context.current, *reversed(context.rounds)]
    seen = 0
    done: list[Round] = []
    for turn in newest_first:
        changed: list[ChatMessage] = []
        for message in reversed(turn):
            if message["role"] == "tool" and seen >= keep and not protect(message):
                message = clear_result(message, store)
            if message.get("tool_calls"):
                seen += 1
            changed.append(message)
        done.append(tuple(reversed(changed)))
    return replace(context, current=done[0], rounds=tuple(reversed(done[1:])))


# endregion clear


# region groups
def split_groups(current: Round) -> tuple[Round, list[Round]]:
    """当前轮分成两部分：第一次调用之前的消息，和一组组「调用加它的全部结果」。"""
    starts = [index for index, message in enumerate(current) if message.get("tool_calls")]
    if not starts:
        return current, []
    ends = [*starts[1:], len(current)]
    groups = [current[start:end] for start, end in zip(starts, ends, strict=True)]
    return current[: starts[0]], groups


# endregion groups


# region drop
def drop_oldest(
    context: Context, target: int, count: Count, protect: Protect = nothing
) -> tuple[Context, Round]:
    """从最旧的开始删，直到不超过 target。先删整轮，再删当前轮里的旧往返，至少留最近一组。"""

    def first(units: Sequence[Round]) -> Round | None:
        """最旧的、可以删的一轮或一组。里面有受保护的消息，就整个留下。"""
        return next((unit for unit in units if not any(map(protect, unit))), None)

    removed: list[ChatMessage] = []
    while size(context, count) > target:
        question, groups = split_groups(context.current)
        if oldest := first(context.rounds):
            rounds = tuple(old for old in context.rounds if old is not oldest)
            context = replace(context, rounds=rounds)
        elif oldest := first(groups[:-1]):
            left = (message for group in groups if group is not oldest for message in group)
            context = replace(context, current=(*question, *left))
        else:
            break
        removed.extend(oldest)
    return context, tuple(removed)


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
