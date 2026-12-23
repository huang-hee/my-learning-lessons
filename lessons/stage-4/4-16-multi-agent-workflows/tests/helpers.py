"""判题共用的几个小工具。"""

import asyncio
from collections.abc import Awaitable, Iterator
from typing import Any

import pytest
from lesson_kit import await_within, explain

WAIT = 1.5


def flatten(error: BaseException) -> Iterator[BaseException]:
    """拆开异常组，也看异常的来源。"""
    yield error
    if isinstance(error, BaseExceptionGroup):
        for item in error.exceptions:
            yield from flatten(item)
    if error.__cause__ is not None:
        yield from flatten(error.__cause__)


async def error_of(awaitable: Awaitable[Any], expected: Any, note: str) -> Any:
    """等它报错，返回其中符合 expected 的那个异常。expected 是异常类，或者某一个异常。"""
    wanted = expected.__name__ if isinstance(expected, type) else repr(expected)
    try:
        result = await await_within(awaitable, seconds=WAIT, note=note)
    except AssertionError:
        raise
    except Exception as error:
        for item in flatten(error):
            if item is expected or (isinstance(expected, type) and isinstance(item, expected)):
                return item
        pytest.fail(explain(note, expected=f"报错，原因是 {wanted}", actual=error))
    pytest.fail(explain(note, expected=f"报错，原因是 {wanted}", actual=f"正常返回 {result!r}"))


async def cancel_and_collect(task: asyncio.Task[Any]) -> None:
    if not task.done():
        task.cancel()
    await asyncio.wait({task}, timeout=WAIT)
