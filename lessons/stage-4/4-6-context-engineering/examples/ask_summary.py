"""写摘要的请求长什么样，失败了怎么办。请求本机的模拟模型。"""

import asyncio

import use_solution  # noqa: F401
from chat import chat_model
from compact import fit
from context import Context, Window, append
from lesson_kit import start_mock_llm
from store import Store
from summary import SUMMARY_PROMPT, summarize_with, transcript
from tasks import SYSTEM, read_month, user
from tokens import count_message


# region failure
async def main(base_url: str) -> None:
    context = Context(SYSTEM, current=(user("找出收入最高的月份。"),))
    for month in range(1, 9):
        context = append(context, read_month(month))

    model = chat_model(base_url)

    async def broken(material: str) -> str:
        """让模拟模型返回 500。"""
        return await summarize_with(model)(f"{material}[[scenario:server-error]]")

    for limit in (4000, 1500):
        window = Window(limit=limit, trigger=1400, target=1000, summary=200, keep=2)
        fitted = await fit(context, window, count_message, Store(), broken)
        print(f"上限 {limit}：当前轮 {len(fitted.current)} 条，摘要：{fitted.summary}")


# endregion failure


if __name__ == "__main__":
    print(SUMMARY_PROMPT)
    print("--- 材料 ---")
    material = transcript("目标是找出收入最高的月份。", read_month(3))
    print("\n".join(line[:70] for line in material.splitlines()))
    print("--- 摘要失败 ---")
    with start_mock_llm() as mock:
        asyncio.run(main(mock.base_url))
