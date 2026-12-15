"""从外面取消一个任务：取消在任务下一次挂起等待的 await 处以 CancelledError 的形式抛出。

在课程目录 lessons/stage-3/3-9-asyncio 下运行：uv run python -m examples.cancel
对照的 JavaScript 版本：node examples/cancel.mjs
"""

import asyncio
import time
from collections.abc import Callable, Coroutine
from typing import Any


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


# region download
async def download() -> str:
    log("download：打开连接")
    try:
        for chunk in range(1, 6):
            await asyncio.sleep(0.1)  # 取消只会在这样挂起等待的 await 处生效
            log(f"download：收到第 {chunk} 块")
        return "完整内容"
    finally:
        log("download：关闭连接")  # 不管正常结束、出错还是被取消，都会执行


# endregion download


# region swallow
async def download_swallowing() -> str:
    try:
        await asyncio.sleep(0.5)
        return "完整内容"
    except asyncio.CancelledError:
        log("download_swallowing：捕获 CancelledError，当作没事发生")
        return "半截内容"  # 错误：取消被吞掉了


# endregion swallow


# region cancel
async def cancel_after(start: Callable[[], Coroutine[Any, Any, str]], seconds: float) -> None:
    task = asyncio.create_task(start())
    await asyncio.sleep(seconds)
    task.cancel()
    log(f"调用方：已调用 cancel()，此刻 task.done() = {task.done()}")
    try:
        result = await task
        log(f"调用方：任务正常返回了 {result!r}，取消没有生效")
    except asyncio.CancelledError:
        log("调用方：await task 抛出 CancelledError")
    log(f"调用方：task.cancelled() = {task.cancelled()}")


# endregion cancel


# region swallow-timeout
async def timeout_with_swallowing() -> None:
    try:
        async with asyncio.timeout(0.25):
            result = await download_swallowing()
        log(f"调用方：没有超时，拿到 {result!r}")
    except TimeoutError:
        log("调用方：超时了")


# endregion swallow-timeout


async def main() -> None:
    print("① 正确处理取消")
    clock.restart()
    await cancel_after(download, 0.25)
    print("② 吞掉 CancelledError")
    clock.restart()
    await cancel_after(download_swallowing, 0.25)
    print("③ 吞掉 CancelledError 之后，asyncio.timeout 也失灵")
    clock.restart()
    await timeout_with_swallowing()


if __name__ == "__main__":
    asyncio.run(main())
