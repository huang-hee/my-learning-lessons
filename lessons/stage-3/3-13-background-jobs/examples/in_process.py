"""比较 FastAPI 的响应后任务与显式持有的 asyncio 任务。"""

import asyncio
from collections.abc import Coroutine
from typing import Any

from fastapi import BackgroundTasks, FastAPI
from starlette.types import Message

# region background
app = FastAPI()


async def record() -> None:
    await asyncio.sleep(0)
    print("同一个进程：记录已写")


@app.post("/log")
async def log(background_tasks: BackgroundTasks) -> dict[str, bool]:
    background_tasks.add_task(record)
    return {"accepted": True}


# endregion background


# region request
async def send(message: Message) -> None:
    if message["type"] == "http.response.body" and not message.get("more_body"):
        print("ASGI：响应体已交给服务器")


async def receive() -> Message:
    return {"type": "http.request", "body": b"", "more_body": False}


async def request() -> None:
    await app(
        {
            "type": "http",
            "method": "POST",
            "path": "/log",
            "scheme": "http",
            "query_string": b"",
            "headers": [],
        },
        receive,
        send,
    )
    print("ASGI：这次应用调用返回")


# endregion request


# region tracked
active: set[asyncio.Task[None]] = set()


def finished(task: asyncio.Task[None]) -> None:
    active.discard(task)
    if not task.cancelled() and (error := task.exception()) is not None:
        print(f"回调收到失败：{type(error).__name__}")


def spawn(work: Coroutine[Any, Any, None]) -> asyncio.Task[None]:
    task = asyncio.create_task(work)
    active.add(task)
    task.add_done_callback(finished)
    return task


async def fail() -> None:
    await asyncio.sleep(0)
    raise OSError("模拟写入失败")


# endregion tracked


# region main
async def main() -> None:
    await request()
    task = spawn(fail())
    print(f"主流程还能继续，持有 {len(active)} 项任务")
    await asyncio.wait({task})
    print(f"回调执行后，持有 {len(active)} 项任务")


if __name__ == "__main__":
    asyncio.run(main())
# endregion main
