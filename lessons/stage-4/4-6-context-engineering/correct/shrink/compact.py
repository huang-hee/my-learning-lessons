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
    text = message["content"]
    if text is None or len(text) <= longest:
        return message
    changed = message.copy()
    changed["content"] = json.dumps(
        {"excerpt": text[:excerpt], "saved": store.save(text), "note": "用 read_saved 读原文"},
        ensure_ascii=False,
    )
    return changed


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
    used = size(context, count)
    if used > window.trigger and used > context.retry_at:
        context = clear_results(context, window.keep, store, protect)
        if size(context, count) > window.target:
            context = await shrink(context, window, count, store, summarize, protect)
    if size(context, count) > window.limit:
        raise InputTooLarge(f"压缩之后还有 {size(context, count)}，上限是 {window.limit}")
    return context


async def shrink(
    context: Context,
    window: Window,
    count: Count,
    store: Store,
    summarize: Summarize,
    protect: Protect,
) -> Context:
    without_summary = replace(context, summary=None)
    kept, removed = drop_oldest(without_summary, window.target - window.summary, count, protect)
    if not removed:
        return context
    summary = await write_summary(context.summary, removed, summarize, window.summary, count, store)
    if summary is not None:
        return replace(kept, summary=summary, retry_at=0)
    if size(context, count) <= window.limit:
        return replace(context, retry_at=window.limit)
    note = "有较早的消息没来得及写进摘要就移除了。"
    earlier = [line for line in (context.summary or "").splitlines() if line != note]
    return replace(kept, summary="\n".join([*earlier, note]))


# endregion fit
