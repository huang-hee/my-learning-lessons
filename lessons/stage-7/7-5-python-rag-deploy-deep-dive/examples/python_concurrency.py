"""不连接真实依赖，通过任务顺序和事件观察协程的行为。"""

import asyncio
import sys
import time
from contextlib import aclosing, suppress
from threading import BoundedSemaphore, Event


# region loop
async def loop_trace(blocking):
    trace = []
    allow_return = asyncio.Event()

    async def query():
        trace.append("开始")
        if blocking:
            time.sleep(0.02)  # 模拟同步 SDK 等待
        else:
            await allow_return.wait()
        trace.append("返回")

    task = asyncio.create_task(query())
    await asyncio.sleep(0)  # 让 query 先进入等待
    trace.append("探针")
    allow_return.set()
    await task
    return " → ".join(trace)


# endregion loop


# region cancellation
async def thread_trace() -> None:
    started, allow_return, released = Event(), Event(), Event()
    slot = BoundedSemaphore(1)

    def query() -> None:
        with slot:
            started.set()
            allow_return.wait()
        released.set()

    task = asyncio.create_task(asyncio.to_thread(query))
    try:
        if not await asyncio.to_thread(started.wait, 5):
            raise TimeoutError("线程未在期望时间内启动")
        task.cancel()
        with suppress(asyncio.CancelledError):
            await task
        print("等待取消后，槽位已归还：", released.is_set())
    finally:
        allow_return.set()
    if not await asyncio.to_thread(released.wait, 5):
        raise TimeoutError("线程未收尾")
    print("放行之后，槽位已归还：", released.is_set())


# endregion cancellation


# region taskgroup
async def group_trace():
    started = asyncio.Event()

    async def semantic():
        try:
            started.set()
            await asyncio.Future()
        finally:
            print("语义清理")

    async def lexical():
        await started.wait()
        raise ValueError("关键词索引不可用")

    try:
        async with asyncio.TaskGroup() as group:
            group.create_task(semantic())
            group.create_task(lexical())
    except* ValueError:
        print("捕获 ValueError")


# endregion taskgroup


# region close
async def close_trace():
    async def consume(managed):
        closed = False

        async def stream():
            nonlocal closed
            try:
                yield "第一段"
                yield "第二段"
            finally:
                closed = True

        pending = stream()
        if managed:
            async with aclosing(pending) as source:
                async for _ in source:
                    break
        else:
            async for _ in pending:
                break
        print("提前退出时，清理完成：", closed)
        await pending.aclose()  # 收尾未受作用域保护的对照

    await consume(False)
    await consume(True)


# endregion close


async def main():
    is_gil_enabled = getattr(sys, "_is_gil_enabled", None)
    print("GIL 状态：", is_gil_enabled() if is_gil_enabled else "未知")
    print("同步等待：", await loop_trace(True))
    print("异步等待：", await loop_trace(False))
    await thread_trace()
    await group_trace()
    await close_trace()


if __name__ == "__main__":
    asyncio.run(main())
