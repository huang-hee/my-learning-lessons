"""写摘要的途中被打断，再用同一个 Compressor 接着跑，不会漏掉工具结果。请求本机的模拟模型。"""

import asyncio

from connect_loop import Compressor, ReportDesk, scripted  # isort: skip
from agent import run_agent
from chat import ChatMessage, Choice
from history import find_problem
from lesson_kit import start_mock_llm
from state import Limits, start_run
from store import Store
from tasks import SYSTEM, read_month, reply, user
from tools import tool_definitions


# region interrupted
async def play(base_url: str, how: str, history: list[ChatMessage]) -> None:
    model, writer = scripted(base_url)
    writing, sent = asyncio.Event(), list[list[ChatMessage]]()

    async def stuck_once(messages: list[ChatMessage], max_output: int) -> Choice:
        if not writing.is_set():  # 第一次写摘要卡住，等着被打断
            writing.set()
            await asyncio.sleep(60)
        return await writer(messages, max_output)

    async def record(messages: list[ChatMessage], max_output: int) -> Choice:
        sent.append(messages)
        return await model(messages, max_output)

    store = Store()
    compress = Compressor(stuck_once, Limits(steps=60), store)
    run = start_run("找出两年里收入最高的月份。", history)

    async def go_on(seconds: float) -> None:
        limits, desk = Limits(steps=60, seconds=seconds), ReportDesk(store)
        await run_agent(run, record, desk, limits, definitions=tool_definitions, prepare=compress)

    task = asyncio.create_task(go_on(2 if how == "超时" else 60))
    await asyncio.wait_for(writing.wait(), 10)
    if how == "取消":
        task.cancel()
    await asyncio.wait([task])

    print(f"{how}：{run.status}，这时历史 {len(run.messages)} 条，", end="")
    print(f"已经取走 {compress.taken} 条，账本最后一行是{run.ledger[-1].label}")
    last, before = run.messages[-1], len(sent)
    await go_on(60)
    legal = find_problem(sent[before]) or "合法"
    print(f"  接着跑：{run.status}，第一次发出的历史{legal}，", end="")
    print(f"最后一条消息{'在' if last in sent[before] else '漏了'}")


# endregion interrupted


async def main(base_url: str) -> None:
    await play(base_url, "超时", [SYSTEM])
    await play(base_url, "取消", [SYSTEM])

    earlier = [message for month in range(1, 12) for message in read_month(month)]
    history = [SYSTEM, user("先读前十一个月。"), *earlier, reply("读完了。")]
    print("历史已经很长，第一次请求之前就要写摘要")
    await play(base_url, "超时", history)
    await play(base_url, "取消", history)


if __name__ == "__main__":
    with start_mock_llm() as mock:
        asyncio.run(main(mock.base_url))
