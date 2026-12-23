"""create_task 的返回值没人保存：任务可能中途消失。

在课程目录 lessons/stage-3/3-9-asyncio 下运行：
    uv run python -m examples.lost_task
"""

import asyncio
import gc
from collections.abc import Coroutine


async def send_later(reader: asyncio.StreamReader, writer: asyncio.StreamWriter) -> None:
    """本机的服务端：连上 0.2 秒后发出数据。"""
    await asyncio.sleep(0.2)
    writer.write("配置已更新".encode())
    writer.close()


# region read
async def read_notice(port: int, name: str) -> None:
    reader, writer = await asyncio.open_connection("127.0.0.1", port)
    try:
        data = await reader.read()  # 对方 0.2 秒后发来数据
        print(f"  {name}：收到 {data.decode()}")
    finally:
        writer.close()
        print(f"  {name}：退出")


# endregion read


# region forget
async def forget(port: int) -> None:
    asyncio.create_task(read_notice(port, "没人保存的任务"))
    await asyncio.sleep(0.1)  # 已经连上，正在等数据
    gc.collect()  # 解释器平时会自己回收，这里手动触发一次
    await asyncio.sleep(0.3)


# endregion forget


# region keep
background: set[asyncio.Task[None]] = set()


def start_background(work: Coroutine[None, None, None]) -> asyncio.Task[None]:
    task = asyncio.create_task(work)
    background.add(task)  # 有人拿着它，就不会被回收
    task.add_done_callback(on_done)
    return task


def on_done(task: asyncio.Task[None]) -> None:
    background.discard(task)
    if not task.cancelled() and (error := task.exception()) is not None:
        print(f"  后台任务失败：{type(error).__name__}")


# endregion keep


async def fail() -> None:
    raise ConnectionError("写审计日志失败")


# region keep-run
async def keep(port: int) -> None:
    start_background(read_notice(port, "保存下来的任务"))
    start_background(fail())
    await asyncio.sleep(0.1)
    gc.collect()
    await asyncio.sleep(0.3)


# endregion keep-run


async def main() -> None:
    server = await asyncio.start_server(send_later, "127.0.0.1", 0)
    port = server.sockets[0].getsockname()[1]
    print("① 不保存返回值", flush=True)
    await forget(port)
    print("② 放进集合，结束时移除")
    await keep(port)
    server.close()


if __name__ == "__main__":
    asyncio.run(main())
