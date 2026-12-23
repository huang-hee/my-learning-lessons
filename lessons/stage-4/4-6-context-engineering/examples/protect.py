"""有的消息要一直留着原文：给 fit 传 protect。不联网。"""

import asyncio

import use_solution  # noqa: F401
from chat import ChatMessage
from compact import fit
from context import Context, InputTooLarge, Window, append, size, to_messages
from store import Store
from tasks import SYSTEM, pretend_summary, read_month, reply, user
from tokens import count_message

MANUAL = "<操作手册>\n写周报要先列数字，再写结论，不写形容词。\n</操作手册>"


# region protect
def is_manual(message: ChatMessage) -> bool:
    return (message["content"] or "").startswith("<操作手册>")


async def main() -> None:
    context = Context(SYSTEM, current=(user(MANUAL), reply("记住了。")))
    context = append(context, [user("读一月到八月的月报。")])
    for month in range(1, 9):
        context = append(context, read_month(month))

    window = Window(limit=4000, trigger=3000, target=1200, summary=200, keep=2)
    print(f"压缩之前 {size(context, count_message)}")
    fitted = await fit(context, window, count_message, Store(), pretend_summary)
    report("不传 protect", fitted)
    fitted = await fit(context, window, count_message, Store(), pretend_summary, protect=is_manual)
    report("protect=is_manual", fitted)

    narrow = Window(limit=1500, trigger=1400, target=1200, summary=200, keep=2)
    try:
        await fit(context, narrow, count_message, Store(), pretend_summary, protect=is_tool)
    except InputTooLarge as error:
        print(f"工具结果全部受保护：{error}")


# endregion protect


def is_tool(message: ChatMessage) -> bool:
    return message["role"] == "tool"


def report(title: str, context: Context) -> None:
    left = "在" if any(map(is_manual, to_messages(context))) else "不在了"
    print(f"{title}：剩 {size(context, count_message)}，手册{left}")


if __name__ == "__main__":
    asyncio.run(main())
