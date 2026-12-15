"""await 不一定让出控制权：只有真正需要等待时，事件循环才有机会去执行别的任务。

在课程目录 lessons/stage-3/3-9-asyncio 下运行：uv run python -m examples.await_yield
对照的 JavaScript 版本：node examples/await_yield.mjs
"""

import asyncio
import time
from collections.abc import Awaitable, Callable


# region no-wait
async def no_wait() -> str:
    return "不需要等待，直接返回"  # 函数体里没有任何需要等待的 await


# endregion no-wait


# region probe
async def did_other_task_run(label: str, wait: Callable[[], Awaitable[object]]) -> None:
    """先排一个别的任务，再执行 wait()，看这次 await 期间别的任务有没有机会执行。"""
    ran: list[bool] = []

    async def other() -> None:
        ran.append(True)

    task = asyncio.create_task(other())
    await wait()
    print(f"{label}：期间别的任务执行了吗？{'执行了' if ran else '没有'}")
    await task


# endregion probe


# region busy
async def busy_loop() -> None:
    """循环里一直 await 不会挂起的协程：有 await，却从不让出，取消和别的任务都插不进来。"""
    deadline = time.perf_counter() + 0.3
    while time.perf_counter() < deadline:
        await no_wait()


# endregion busy


async def main() -> None:
    # region cases
    done_task = asyncio.create_task(no_wait())
    await asyncio.sleep(0)  # 让 done_task 先执行完

    await did_other_task_run("① await 不会挂起的协程", no_wait)
    await did_other_task_run("② await 已经完成的任务", lambda: done_task)
    await did_other_task_run("③ await asyncio.sleep(0)", lambda: asyncio.sleep(0))
    # endregion cases

    # region busy-cancel
    started = time.perf_counter()
    task = asyncio.create_task(busy_loop())
    await asyncio.sleep(0.05)  # 打算 0.05 秒后取消 busy_loop
    elapsed = time.perf_counter() - started
    print(f"④ 调用方醒来准备取消时已经过了 {elapsed:.2f} 秒，busy_loop 已经结束：{task.done()}")
    task.cancel()
    await task
    # endregion busy-cancel


if __name__ == "__main__":
    asyncio.run(main())
