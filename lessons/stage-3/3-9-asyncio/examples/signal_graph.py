"""给正在运行的进程发信号，让它打印自己的调用图。要 Python 3.14，Windows 不支持这种信号处理。

在课程目录 lessons/stage-3/3-9-asyncio 下运行，它会打印进程号，10 秒后自己结束：
    uv run python -m examples.signal_graph
再开一个终端：
    kill -USR1 <进程号>
"""

import asyncio
import os
import signal
import sys


# region handler
def print_tasks() -> None:
    for task in asyncio.all_tasks():
        asyncio.print_call_graph(task, file=sys.stderr)  # 标准错误按行输出，不会攒着


async def main() -> None:
    asyncio.get_running_loop().add_signal_handler(signal.SIGUSR1, print_tasks)
    print("进程号", os.getpid(), flush=True)
    await serve()


# endregion handler


async def query() -> None:
    await asyncio.sleep(10)


async def serve() -> None:
    async with asyncio.TaskGroup() as group:
        group.create_task(query(), name="查知识库")


if __name__ == "__main__":
    asyncio.run(main())
