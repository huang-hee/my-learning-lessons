"""排查「卡在哪」：调试模式报告占住事件循环的那一步，调用图列出谁在等谁。

在课程目录 lessons/stage-3/3-9-asyncio 下运行：
    uv run python -m examples.debug_tools
"""

import asyncio
import sys
import time


# region slow
def read_file() -> str:
    time.sleep(0.3)  # 模拟读一个很大的文件
    return "报表"


async def load_report() -> str:
    return read_file()  # 同步函数直接在事件循环里执行


async def find_blocking() -> None:
    await asyncio.create_task(load_report(), name="读报表")


# endregion slow


# region graph
async def query(source: str) -> None:
    await asyncio.sleep(1)


async def answer() -> None:
    async with asyncio.TaskGroup() as group:
        group.create_task(query("知识库"), name="查知识库")
        group.create_task(query("工单"), name="查工单")


async def who_is_waiting() -> None:
    task = asyncio.create_task(answer(), name="回答用户")
    await asyncio.sleep(0.05)
    stuck = next(each for each in asyncio.all_tasks() if each.get_name() == "查知识库")
    asyncio.print_call_graph(stuck)
    task.cancel()
    await asyncio.wait({task})


# endregion graph


if __name__ == "__main__":
    print("① 调试模式", flush=True)
    asyncio.run(find_blocking(), debug=True)
    print("② 调用图", flush=True)
    if sys.version_info >= (3, 14):
        asyncio.run(who_is_waiting())
    else:
        print("print_call_graph 要 Python 3.14")
