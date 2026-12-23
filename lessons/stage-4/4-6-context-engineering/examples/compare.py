"""同一个任务用五种办法跑一遍，比较大小、缓存、费用和留下的信息。不联网。"""

import asyncio
from collections.abc import Awaitable, Callable
from dataclasses import replace

import use_solution  # noqa: F401
from bill import Rates, bill, request_pieces
from chat import ChatMessage
from compact import clear_results, fit, split_groups
from context import Context, Window, append, size, to_messages
from store import Store
from tasks import SYSTEM, pretend_summary, read_month, user
from tokens import count_message
from tools import income_of

MONTHS = 24
WINDOW = Window(limit=6000, trigger=4500, target=2600, summary=300, keep=3)
CLEAR_ONLY = replace(WINDOW, target=WINDOW.trigger)
store = Store()
written: list[int] = []  # 每次写摘要读了多少材料


async def summarize(material: str) -> str:
    written.append(count_message({"role": "user", "content": material}))
    return await pretend_summary(material)


# region strategies
async def keep_all(context: Context) -> Context:
    return context


async def sliding(context: Context) -> Context:
    """只留最近 6 组，更早的直接丢掉。"""
    question, groups = split_groups(context.current)
    return replace(context, current=(*question, *(m for group in groups[-6:] for m in group)))


async def clear_every_time(context: Context) -> Context:
    return clear_results(context, 3, store)


async def clear_at_trigger(context: Context) -> Context:
    if size(context, count_message) <= WINDOW.trigger:
        return context
    return clear_results(context, 3, store)


async def clear_and_summarize(context: Context) -> Context:
    return await fit(context, WINDOW, count_message, store, summarize)


# endregion strategies


# region look-for
def look_for(messages: list[ChatMessage], month: int) -> str:
    """现在的上下文里，还能不能知道某个月的收入。"""
    text = "\n".join(message["content"] or "" for message in messages)
    if f"收入 {income_of(month)} 万元" in text or f"{month} 月 {income_of(month)}" in text:
        return "看得到"
    asked = any(f'"month":{month}}}' in str(message.get("tool_calls")) for message in messages)
    return "要再读一次" if asked else "不知道有过"


# endregion look-for


async def play(title: str, strategy: Callable[[Context], Awaitable[Context]]) -> None:
    written.clear()
    context = Context(SYSTEM, current=(user("找出两年里收入最高的月份。"),))
    requests = []
    for month in range(1, MONTHS + 1):
        context = await strategy(append(context, read_month(month)))
        requests.append(request_pieces(to_messages(context)))
    total, hit, cost = bill(requests, Rates())
    largest = max(map(len, requests))
    print(
        f"{title}：最大 {largest}，共 {total}，命中 {hit / total:.0%}，"
        f"费用 {cost + sum(written):.0f}，多请求 {len(written)} 次，"
        f"第 1 个月{look_for(to_messages(context), 1)}"
    )


async def main() -> None:
    await play("全部保留", keep_all)
    await play("滑动窗口", sliding)
    await play("每次都清旧结果", clear_every_time)
    await play("到线才清旧结果", clear_at_trigger)
    await play("到线才清，再写摘要", clear_and_summarize)


if __name__ == "__main__":
    asyncio.run(main())
