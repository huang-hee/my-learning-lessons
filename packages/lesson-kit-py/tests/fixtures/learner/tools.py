"""假装是学习者写的代码：各种会出错、会卡住的函数。"""

import asyncio
import time


def add(a: int, b: int) -> int:
    return a + b


def spin() -> None:
    while True:
        pass


def nap() -> None:
    time.sleep(60)


def fail() -> None:
    raise KeyError("missing")


def leave() -> None:
    raise SystemExit(3)


async def echo(value: str) -> str:
    await asyncio.sleep(0.01)
    return value


async def wait_forever() -> None:
    await asyncio.Event().wait()


async def block() -> None:
    time.sleep(60)  # noqa: ASYNC251 故意阻塞事件循环


async def busy() -> None:
    while True:
        pass


async def stubborn() -> None:
    while True:
        try:
            await asyncio.sleep(60)
        except asyncio.CancelledError:
            pass


async def broken() -> None:
    await asyncio.sleep(0)
    raise ValueError("bad")


# 要求是 truncate(text, limit)：limit 写成了仅关键字参数
def truncate(text: str, *, limit: int) -> str:
    return text[:limit]
