"""压缩上下文：移走大结果，清掉旧结果，删掉最旧的消息并留下摘要。"""

# region imports
import json
from collections.abc import Sequence

from chat import ChatMessage
from context import (
    Context,
    Count,
    Protect,
    Round,
    Window,
    nothing,
    state_message,
    summary_message,
)
from store import Store
from summary import Summarize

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
def clear_results(context: Context, keep: int, store: Store, protect: Protect = nothing) -> Context:
    """除了最近 keep 组，其他工具结果都换成编号。调用和结果一条都不少。"""
    return context


# endregion clear


# region groups
def split_groups(current: Round) -> tuple[Round, list[Round]]:
    """当前轮分成两部分：第一次调用之前的消息，和一组组「调用加它的全部结果」。"""
    return current, []


# endregion groups


# region drop
def drop_oldest(
    context: Context, target: int, count: Count, protect: Protect = nothing
) -> tuple[Context, Round]:
    """从最旧的开始删，直到不超过 target。先删整轮，再删当前轮里的旧往返，至少留最近一组。"""
    return context, ()


# endregion drop


# region summarize
async def write_summary(
    old: str | None,
    removed: Sequence[ChatMessage],
    summarize: Summarize,
    longest: int,
    count: Count,
    store: Store,
) -> str | None:
    """概括上一份摘要和要移除的消息。请求失败、内容为空或太长，都返回 None。"""
    return None


# endregion summarize


# region put-summary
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
    return context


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
    return context


# endregion fit
