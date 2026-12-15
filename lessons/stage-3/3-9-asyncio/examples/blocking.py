"""同步阻塞调用会让整个事件循环停住；to_thread 能把它挪到线程里，但取消时线程不会停。

心跳任务每 0.1 秒打印一次。事件循环被卡住时，心跳会断档。

在课程目录 lessons/stage-3/3-9-asyncio 下运行：uv run python -m examples.blocking
"""

import asyncio
import time


class Clock:
    """打印时带上从 restart 起经过的秒数。"""

    def __init__(self) -> None:
        self.restart()

    def restart(self) -> None:
        self._start = time.perf_counter()

    def log(self, text: str) -> None:
        print(f"[{time.perf_counter() - self._start:.2f}s] {text}")


clock = Clock()
log = clock.log


async def heartbeat() -> None:
    while True:
        await asyncio.sleep(0.1)
        log("心跳")


# region slow-parse
def slow_parse() -> str:
    """模拟很慢的同步函数：解析大文档、压缩图片、调用没有 async 版本的库。"""
    time.sleep(0.32)
    log("slow_parse：完成")
    return "解析结果"


# endregion slow-parse


# region blocking
async def call_directly() -> None:
    slow_parse()  # 同步调用：这 0.32 秒里事件循环什么都做不了


# endregion blocking


# region to-thread
async def call_in_thread() -> None:
    await asyncio.to_thread(slow_parse)  # 在线程里执行，事件循环继续处理别的任务


# endregion to-thread


# region cancel-thread
async def cancel_thread() -> None:
    task = asyncio.create_task(asyncio.to_thread(slow_parse))
    await asyncio.sleep(0.12)
    task.cancel()
    try:
        await task
    except asyncio.CancelledError:
        log("调用方：任务已取消，不再等结果")


# endregion cancel-thread


async def main() -> None:
    scenes = [
        ("① 直接调用同步函数", call_directly),
        ("② 用 to_thread 调用", call_in_thread),
        ("③ 取消 to_thread 的任务", cancel_thread),
    ]
    for title, scene in scenes:
        print(title)
        clock.restart()
        beating = asyncio.create_task(heartbeat())
        await asyncio.sleep(0.05)
        await scene()
        await asyncio.sleep(0.25)  # 再看一会儿心跳和线程
        beating.cancel()
        await asyncio.wait({beating})  # 等心跳任务真正结束，再进入下一幕


if __name__ == "__main__":
    asyncio.run(main())
