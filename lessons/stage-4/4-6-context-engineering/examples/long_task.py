"""一个问题引出 24 次工具调用。每次请求前压缩，并让严格的模拟模型检查历史合不合法。"""

import asyncio

import use_solution  # noqa: F401
from chat import Choice, Model, chat_model
from compact import fit, measure
from context import Context, Window, append, size, to_messages
from lesson_kit import start_mock_llm
from store import Store
from tasks import SYSTEM, pretend_summary, read_month, user
from tokens import count_message

WINDOW = Window(limit=4000, trigger=3000, target=1800, summary=300, keep=3)


async def ask(model: Model, context: Context) -> Choice:
    return await model(to_messages(context), 200)


# region long-task
async def main(base_url: str) -> None:
    model, store = chat_model(base_url), Store()
    full = context = Context(SYSTEM, current=(user("找出两年里收入最高的月份。"),))
    for month in range(1, 25):
        full = append(full, read_month(month))
        added = append(context, read_month(month))
        context = await fit(added, WINDOW, count_message, store, pretend_summary)
        await ask(model, context)  # 历史不合法时会抛出 ModelError
        if context is not added:
            before, after = size(added, count_message), size(context, count_message)
            print(
                f"读到第 {month:>2} 个月：{before} → {after}，当前轮留下 {len(context.current)} 条"
            )

    print(f"不压缩要发 {size(full, count_message)}，压缩后 {size(context, count_message)}")
    print(f"摘要：{context.summary}")
    print({name: used for name, used in measure(context, count_message).items() if used})


# endregion long-task


if __name__ == "__main__":
    with start_mock_llm() as mock:
        asyncio.run(main(mock.base_url))
